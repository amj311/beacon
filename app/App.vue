<script setup lang="ts">
import { useUserStore } from './stores/user.store';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import PromptModal from './components/utils/PromptModal.vue';
import Snackbar from './components/utils/Toast.vue';
import Message from 'primevue/message';
import Button from 'primevue/button';
import { useDeviceStore } from './stores/device.store';
import { time } from '@core/utils/timeUtils.js';
import LoginForm from './components/LoginForm.vue';
import MapView from './views/MapView.vue';
import ShareEditDrawer from './components/ShareEditDrawer.vue';
import { useMapStore } from './stores/map.store.js';
import request, { baseApiUrl } from './services/request';
import { deviceLog, wait } from '@core/utils/miscUtils';
import { CapacitorApkInstaller, type InstallPermissionResult } from './utils/apkInstaller';
import { Capacitor } from '@capacitor/core';
import { useAppStore } from './stores/app.store';
import DrawerModal from './components/utils/DrawerModal.vue';
import { storeShareLinkParams } from './services/shareLinkService';
import Icon from './components/utils/Icon.vue';

const userStore = useUserStore();
const sessionInterval = setInterval(userStore.loadSessionData, time(1, 'minute').ms);

const waitingForAuth = ref(true);
const waitingForFonts = ref(true);
const waitingForShareLinkCheck = ref(true);
const waitingForUpdateCheck = ref(true);
const apkUpdatePrompt = ref<InstanceType<typeof DrawerModal> | null>(null);
const installPermissionModal = ref<InstanceType<typeof DrawerModal> | null>(null);
const installPermissionMessage = ref('Android needs permission to install updates from this app.');
const apkUpdateUrgent = ref(false);
const apkUpdateLoading = ref(false);
const apkUpdatePromptMessage = ref('');
let installPermissionListener: { remove: () => Promise<void> } | undefined;

setTimeout(() => {
	waitingForAuth.value = false;
}, 1000); // wait for 1 second before showing the app

onBeforeUnmount(() => {
	clearInterval(sessionInterval);
	void installPermissionListener?.remove();
});

async function checkForUpdates() {
	try {
		const versions = await useAppStore().loadVersions();
		const { data } = await request.post('/updates/check', { version_name: versions.bundle.version, version_build: versions.native });
		deviceLog("CHECK RESULT", data);

		// If server indicates a native APK update is needed
		if (data?.updateApk) {
			apkUpdateUrgent.value = Boolean(data.urgent);
			apkUpdatePromptMessage.value = '';
			deviceLog("APK update available", apkUpdateUrgent.value ? 'urgent' : 'optional');
			apkUpdatePrompt.value?.trigger()?.open();
		}
	}
	catch(e) {
		deviceLog("Failed to check for updates", JSON.stringify(e));
	}
}

function cancelApkUpdate() {
	if (apkUpdateUrgent.value || apkUpdateLoading.value) return;
	apkUpdatePrompt.value?.trigger()?.close();
}

async function confirmApkUpdate() {
	if (apkUpdateLoading.value) return;
	apkUpdateLoading.value = true;
	apkUpdatePromptMessage.value = 'Downloading the update. Keep Beacon open until Android’s installer appears.';

	const result = await triggerApkInstall();
	apkUpdateLoading.value = false;

	if (result === 'started') {
		apkUpdatePrompt.value?.trigger()?.close();
	} else if (result === 'permission-required') {
		apkUpdatePrompt.value?.trigger()?.close();
		installPermissionModal.value?.trigger()?.open();
	} else if (result === 'skipped') {
		apkUpdatePromptMessage.value = 'APK updates can only be installed in the Android app.';
	}
}

async function triggerApkInstall(): Promise<'started' | 'permission-required' | 'failed' | 'skipped'> {
	// Only run on native platforms (Android)
	if (!Capacitor.isNativePlatform()) {
		deviceLog('APK install skipped: not on native Android');
		return 'skipped';
	}

	try {
		await installLatestApk();
		return 'started';
	} catch (error: any) {
		if (error?.code === 'UNKNOWN_SOURCES_DISABLED') {
			installPermissionMessage.value = 'To install this update, allow Beacon to install unknown apps. You can change this permission in Android Settings.';
			return 'permission-required';
		}
		deviceLog('APK install failed', JSON.stringify(error));
		apkUpdatePromptMessage.value = 'The update could not be started. Check your connection and try again.';
		return 'failed';
	}
}

async function installLatestApk() {
	const result = await CapacitorApkInstaller.installApk({ apkUrl: baseApiUrl + '/downloads/android/latest' });
	deviceLog('APK install result', JSON.stringify(result));
}

function closeInstallPermissionModal() {
	installPermissionModal.value?.trigger()?.close();
}

async function requestPermissionAndRetry() {
	closeInstallPermissionModal();
	try {
		const { granted, settingsOpened } = await CapacitorApkInstaller.requestInstallPermission();
		if (granted) {
			await triggerApkInstall();
		} else if (!settingsOpened) {
			installPermissionMessage.value = 'Permission is still disabled. Allow Beacon to install unknown apps in Settings, then try again.';
			installPermissionModal.value?.trigger()?.open();
		}
	} catch (error) {
		deviceLog('Failed to request APK install permission', JSON.stringify(error));
		installPermissionMessage.value = 'Could not open Android Settings. Please enable “Install unknown apps” for Beacon manually, then try again.';
		installPermissionModal.value?.trigger()?.open();
	}
}

async function onInstallPermissionResult({ granted }: InstallPermissionResult) {
	if (granted) {
		deviceLog('APK install permission granted; retrying update');
		const result = await triggerApkInstall();
		if (result === 'failed') {
			apkUpdatePrompt.value?.trigger()?.open();
		} else if (result === 'permission-required') {
			installPermissionModal.value?.trigger()?.open();
		}
		return;
	}

	installPermissionMessage.value = 'Permission is still disabled. Allow Beacon to install unknown apps in Settings, then try again.';
	installPermissionModal.value?.trigger()?.open();
}

// Update check
onMounted(async () => {
	if (Capacitor.isNativePlatform()) {
		installPermissionListener = await CapacitorApkInstaller.addListener(
			'installPermissionResult',
			onInstallPermissionResult,
		);
		await checkForUpdates();
	}
	waitingForUpdateCheck.value = false;
});

// Share link check
onMounted(async () => {
	await wait(200);
	storeShareLinkParams();
	waitingForShareLinkCheck.value = false;
});

// Wait for fonts
onMounted(async () => {
	// ── Stage 1: ensure the CSS file itself is loaded ──
	// Without this, the @font-face rules aren't registered yet,
	// so document.fonts.* will resolve immediately (0 pending fonts).
	const link = document.querySelector('link[href*="fonts.googleapis.com"]') as any;

	console.log(link);
	link.addEventListener('load', console.log)

	// await new Promise<void>((resolve, reject) => {
	// 	if (!link) return reject(new Error('Font link not found'));
	// 	// link.complete is true for synchronously-loaded stylesheets
	// 	if (link.complete || link.readyState === 'complete') return resolve();
	// 	link.addEventListener('load', resolve, { once: true });
	// 	link.addEventListener('error', reject, { once: true });
	// });

	console.log('here')

	waitingForFonts.value = false;

	// ── Stage 2: ensure the actual .woff2 file is downloaded ──
	// document.fonts.load() triggers the download and resolves when
	// the font is decoded and available for rendering.
	await document.fonts.load('48px "Material Symbols Rounded"');

	// Belt-and-suspenders: flush any remaining pending loads
	// (other weight/axis variants, secondary font faces, etc.)
	await document.fonts.ready;

	waitingForFonts.value = false;
});

const waiting = computed(() => waitingForAuth.value || waitingForUpdateCheck.value || waitingForShareLinkCheck.value || waitingForFonts.value);

</script>

<template>
	<!-- Message styles used for Toast are not bundled unless the component is used somewhere -->
	<Message severity="info" style="display: none;" />

	<div class="app h-full" :class="{ touch: useDeviceStore().isTouch }">
		<div v-if="waiting || !userStore.hasLoadedSessionData" class="flex flex-column align-items-center" style="padding-top: calc(15vh - 5rem)">
			<img src="./assets/logo-orbit.png" alt="beacon Logo" class="mb-2" style="width: 15em" />
			<div>Loading...</div>
		</div>

		<LoginForm v-else-if="!userStore.hasAuth" />

		<div v-else class="app-container">
			<main class="app-content relative">
				<MapView :ref="mapRef => useMapStore().setMapRef(mapRef as InstanceType<typeof MapView>)" />
				<RouterView v-slot="{ Component }">
					<component :is="Component" />
				</RouterView>
			</main>
		</div>

	</div>

	<ShareEditDrawer ref="shareEditDrawer" />
	<DrawerModal
		ref="apkUpdatePrompt"
		:title="apkUpdateUrgent ? 'Required app update' : 'App update available'"
		:modal="true"
		:block-scroll="true"
		:closeable="!apkUpdateUrgent && !apkUpdateLoading"
		:dismissable="!apkUpdateUrgent && !apkUpdateLoading"
	>
		<div class="flex flex-column gap-3 py-2">
			<p v-if="apkUpdatePromptMessage" role="status">{{ apkUpdatePromptMessage }}</p>
			<p v-else-if="apkUpdateUrgent">A required update is available. Update Beacon now to continue using the app.</p>
			<p v-else>A new version of Beacon is available. Would you like to update now?</p>

			<p>
				<i class="pi pi-info-circle"/>
				If you need to uninstall the app, make sure you log in and back up your data first.
			</p>
			<div class="flex justify-content-end gap-2">
				<Button v-if="!apkUpdateUrgent" label="Later" severity="secondary" text :disabled="apkUpdateLoading" @click="cancelApkUpdate" />
				<Button
					:label="apkUpdateLoading ? 'Updating…' : 'Update now'"
					icon="pi pi-download"
					:loading="apkUpdateLoading"
					:disabled="apkUpdateLoading"
					@click="confirmApkUpdate"
				/>
			</div>
		</div>
	</DrawerModal>
	<DrawerModal
		ref="installPermissionModal"
		title="Allow app updates"
		:modal="true"
		:block-scroll="true"
		:closeable="!apkUpdateUrgent"
		:dismissable="!apkUpdateUrgent"
	>
		<div class="flex flex-column gap-3 py-2">
			<p>{{ installPermissionMessage }}</p>
			<div class="flex justify-content-end gap-2">
				<Button v-if="!apkUpdateUrgent" label="Not now" severity="secondary" text @click="closeInstallPermissionModal" />
				<Button label="Open Settings" icon="pi pi-cog" @click="requestPermissionAndRetry" />
			</div>
		</div>
	</DrawerModal>
	<PromptModal />
	<Snackbar />

	<!-- kickoff assets loading -->
	<div class="opacity-0">
		<Icon source_id="😁" />
		<Icon source_id="commit" />
	</div>
</template>

<style scoped>

.app-container {
	display: flex;
	flex-direction: column;
	height: 100%;
}

.app-header {
	padding: 1rem;
	background-color: #f5f5f5;
	border-bottom: 1px solid #e0e0e0;
}

.main-nav {
	display: flex;
}

.nav-link {
	padding: 0.5rem 1rem;
	text-decoration: none;
	color: #333;
	font-weight: 500;
}

.nav-link.router-link-active {
	color: #4CAF50;
	border-bottom: 2px solid #4CAF50;
}

.app-content {
	flex: 1;
}
</style>
