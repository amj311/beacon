<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import 'leaflet/dist/leaflet.css';
import DrawerModal from './utils/DrawerModal.vue';
import Button from 'primevue/button';
import Stepper from 'primevue/stepper';
import StepPanels from 'primevue/steppanels';
import StepPanel from 'primevue/steppanel';
import QrScanner from './QrScanner.vue';
import { ACTIVE_REQUEST_THRESHOLD_MS, type EncryptedLocationPayload, type LocationShareApi, type ProfileDetails, type ShareInit, type ShareLink, type ShareRequest, type TimelineNode } from '@core/models/LocationShare.js';
import request, { mainAppUrl } from '@/services/request.js';
import { CryptoUtils } from '@core/utils/crypto.js';
import { AuthService } from '@/services/authService.js';
import Message from 'primevue/message';
import { time } from '@core/utils/timeUtils.js';
import InputText from 'primevue/inputtext';
import QrCode from './QrCode.vue';
import { useShareStore } from '@/stores/shares.store.js';
import { useUserStore } from '@/stores/user.store.js';
import ProfileAvatar from './ProfileAvatar.vue';
import { deviceLog, peek, wait } from '@core/utils/miscUtils.js';
import ToggleSwitch from 'primevue/toggleswitch';
import { pullLocation } from '@core/utils/geoUtils.js';
import { StorageService, StorageKeys } from '@/services/StorageService.js';
import { useRouter } from 'vue-router';
import { Share } from '@capacitor/share';
import { useToast } from './utils/Toast.vue';

const drawerModal = ref<InstanceType<typeof DrawerModal> | null>(null);

defineExpose({ open });

const mode = ref<'approve' | 'request' | 'complete'>('approve');
const makeRequestMode = ref<'qr' | 'link'>('qr');
const step = ref(1);

async function open(preloadLinkCode?: string, preloadLinkPassword?: string) {
	updateShareInit();
	mode.value = 'approve';
	step.value = 1;
	
	// Try to load existing link from local storage
	const savedLink = await StorageService.get<{
		code: string;
		password: string;
		expires_at_ms: number;
		payload: string;
	}>(StorageKeys.SHARE_LINK, null);
	
	if (savedLink && savedLink.expires_at_ms > Date.now()) {
		// Use existing link
		localLink.value = savedLink;
	} else {
		// Clean up expired link
		if (savedLink) {
			await StorageService.delete(StorageKeys.SHARE_LINK);
		}
		localLink.value = null;
	}
	
    drawerModal.value?.trigger()?.open();
	
	// If preload link code/password provided, switch to link input mode and fill fields
	if (preloadLinkCode && preloadLinkPassword) {
		
		mode.value = 'request';
		makeRequestMode.value = 'link';
		step.value = 1;
		linkCodeInput.value = preloadLinkCode;
		linkPasswordInput.value = preloadLinkPassword.replace(/-/g, '').replace(/(.{4})/g, '$1-').replace(/-$/, '').toUpperCase();
		// Auto-submit after a brief delay to let the UI render
		setTimeout(() => {
			// handleLinkInput();
		}, 500);
	}
	else {
		startPolling();
	}
	
}


const isConfirming = ref(false);
const confirmErrorMessage = ref('');

const shareFromPayload = ref<ShareInit>();
const shareProfile = ref(true);

// Local link state for link-based sharing
const localLink = ref<{
	code: string;
	password: string;
	expires_at_ms: number;
	payload: string;
} | null>(null);

const isGeneratingLink = ref(false);

// Link input drawer state
const showLinkInput = ref(false);
const linkCodeInput = ref('');
const linkPasswordInput = ref('');
const linkFetchError = ref('');

// Perhaps useful for a cycling qr in the future
function updateShareInit() {
	const { device_id, exchange_public_key } = (AuthService.deviceCredentials || {});
	shareFromPayload.value = {
		role: 'share_init',
		fromDeviceId: device_id || '',
		expiresAt: Date.now() + ACTIVE_REQUEST_THRESHOLD_MS,
		fromExchangeKey: exchange_public_key || '',
		profile: shareProfile.value ? useUserStore().profile : null,
	};
	deviceLog("SHARE INIT PAYLOAD", shareFromPayload.value)
}
/**
 * Generate a new share link and save it to local storage.
 */
async function generateAndSaveLink() {
	isGeneratingLink.value = true;
	try {
		const { device_id, exchange_public_key } = (AuthService.deviceCredentials || {});
		const initPayload: ShareInit = {
			role: 'share_init',
			fromDeviceId: device_id || '',
			expiresAt: Date.now() + ACTIVE_REQUEST_THRESHOLD_MS,
			fromExchangeKey: exchange_public_key || '',
			profile: shareProfile.value ? useUserStore().profile : null,
		};
		
		const { password, link } = await CryptoUtils.generateShareLink(initPayload);
		
		// Save to local storage
		await StorageService.set(StorageKeys.SHARE_LINK, {
			code: link.code,
			password,
			expires_at_ms: link.expires_at_ms,
			payload: link.payload,
		});
		
		localLink.value = {
			code: link.code,
			password,
			expires_at_ms: link.expires_at_ms,
			payload: link.payload,
		};
		
		// Also save to server so others can look it up
		await request.post('/shares/link/me', {
			code: link.code,
			expires_at_ms: link.expires_at_ms,
			payload: link.payload,
		});
		
		deviceLog("SHARE LINK GENERATED", { code: link.code, expires_at_ms: link.expires_at_ms });
	} catch (e) {
		console.error('Failed to generate share link:', e);
		confirmErrorMessage.value = 'Failed to generate share link';
	} finally {
		isGeneratingLink.value = false;
	}
}

function refreshLink() {
	generateAndSaveLink();
}

async function handleLinkInput() {
	linkFetchError.value = '';
	const code = linkCodeInput.value.trim();
	const password = linkPasswordInput.value.trim();
	
	if (!code || !password) {
		linkFetchError.value = 'Both code and password are required.';
		return;
	}
	
	try {
		const { data } = await request.get(`/shares/link/lookup/${code}`);
		
		if (!data.data) {
			linkFetchError.value = 'Link not found or expired.';
			return;
		}
		
		const link = data.data;
		
		// Try to decrypt with the provided password
		const initPayload = CryptoUtils.decryptShareLink(password, link) as ShareInit;

		// Validate the decrypted payload
		if (!initPayload.fromDeviceId 
			|| initPayload.fromDeviceId === AuthService.deviceCredentials!.device_id
			|| !initPayload.fromExchangeKey
		) {
			linkFetchError.value = 'Invalid or expired link.';
			return;
		}
		
		void moveToCreateRequestPage(initPayload);
	} catch (e) {
		console.error('Failed to fetch/decrypt link:', e);
		linkFetchError.value = 'Failed to load link. Check the code and password.';
	}
}

function formatPasswordInput(event: Event) {
	const input = event.target as HTMLInputElement;
	const raw = input.value.replace(/-/g, ''); // silently strip dashes
	// Auto-format with dashes every 4 chars: XXXX-XXXX-XXXX
	linkPasswordInput.value = raw.replace(/(.{4})/g, '$1-').replace(/-$/, '').toUpperCase();
}

const showCopySuccess = ref(false);

async function shareLink() {
	if (!localLink.value) return;
	const linkUrl = mainAppUrl + `?shareLinkId=${localLink.value?.code}&pw=${localLink.value?.password}`;
	try {
		await Share.share({
			title: 'Encrypted location sharing with Beacon',
			text: "Let's share our location with each other",
			url: linkUrl,
		});
	}
	catch {
		await navigator.clipboard.writeText(linkUrl);
		useToast().add({
			tone: 'success',
			title: 'Copied to clipboard!'
		});
		showCopySuccess.value = true;
		await wait(3000);
		showCopySuccess.value = false;
	}
}

// receiving device creates share request
const reciprocateShare = ref(true);
const shareRequest = ref<ShareRequest | null>();

// polling on both ends
const POLL_INTERVAL_MS = time(1, 'second').ms;
const POLL_MAX_MS = ACTIVE_REQUEST_THRESHOLD_MS;
const pollingStart = ref(0);
const pollTimedOut = ref(false);
const pollRequestTimer = ref<ReturnType<typeof setInterval> | null>(null);

function startPolling() {
	endPolling();
	pollTimedOut.value = false;
	pollingStart.value = Date.now();
	pollRequestTimer.value = setInterval(pollRequests, POLL_INTERVAL_MS);
}
async function pollRequests() {
	// just branch here based on mode
	if (mode.value === 'approve') {
		const { data } = await request.get('/shares/poll-request/' + AuthService.deviceCredentials?.device_id, { timeout: 1000 });
		if (data.data) {
			endPolling();
			handleFoundRequest(data.data);
		}
	}
	if (mode.value === 'request') {
		const { data } = await request.get('/shares/poll-approval/' + AuthService.deviceCredentials?.device_id +'/' +shareRequest.value!.from_device_id, { timeout: 1000 });
		if (data.data) {
			endPolling();
			const { shareFromApprover } = data.data;
			const approverLocation = peek<{ location: string }>(shareFromApprover.locationUpdates)?.location;
			otherDeviceLocation.value = approverLocation ? CryptoUtils.decryptLocation(CryptoUtils.base64urlToBytes(groupKey.value), JSON.parse(approverLocation)) : undefined;
			doCompleteAndEdit(data.data);
		}
	}

	if (Date.now() > pollingStart.value + POLL_MAX_MS) {
		endPolling(true);
	}
}
function endPolling(timedOut = false) {
	pollingStart.value = 0;
	clearInterval(pollRequestTimer.value!);
	pollTimedOut.value = timedOut;
}

onBeforeUnmount(endPolling);

watch(() => drawerModal.value?.trigger()?.show, (show) => {
	if (!show) endPolling();
})

watch(() => shareFromPayload.value, () => {
	if (pollingStart.value || pollTimedOut.value) {
		startPolling();
	}
});


function handleInitCodes(codes: Array<string>) {
	for (const code of codes) {
		try {
			const payload = JSON.parse(code) as ShareInit;
			deviceLog("QR payload", code);
			if (payload.fromDeviceId
				&& payload.fromDeviceId !== AuthService.deviceCredentials!.device_id
				&& payload.fromExchangeKey
				&& new Date(payload.expiresAt).getTime() > Date.now()
			) {
				deviceLog("code accepted")
				moveToCreateRequestPage(payload);
			}
			else {
				confirmErrorMessage.value = "Couldn't read that... Are you scanning the correct code?";
			}
		} catch {}
	}
}

async function moveToCreateRequestPage(initPayload: ShareInit) {
	confirmErrorMessage.value = "";
	isConfirming.value = true;
	console.log("here")

	try {
		const wrappedKey = await CryptoUtils.createShareRequest(
			AuthService.deviceCredentials!.device_id,
			CryptoUtils.base64urlToBytes(AuthService.deviceCredentials!.exchange_private_key),
			CryptoUtils.base64urlToBytes(initPayload.fromExchangeKey),
			useUserStore().profile,
			reciprocateShare.value ? await pullLocation() : null,
		);
		const { data } = await request.post('/shares/init-request', {
			...wrappedKey.request,
			from_device_id: initPayload.fromDeviceId,
			acting_device_id: wrappedKey.request.to_device_id,
			reciprocate: reciprocateShare.value,
		});
		console.log("HERE! MADE REQUEST!")
		if (data.data) {
			shareFromPayload.value = initPayload;
			shareRequest.value = data.data;
			groupKey.value = wrappedKey.groupKey;
			groupFingerprint.value = wrappedKey.groupFingerprint;
			startPolling();
		}
	}
	catch (e) {
		console.warn(e);
		confirmErrorMessage.value = 'Could not pair with device.';
		isConfirming.value = false;
		return;
	}

	isConfirming.value = false;
	mode.value = 'request';
	step.value = 2;
}

// when sharing device has found an active request
async function handleFoundRequest(request: ShareRequest) {
	confirmErrorMessage.value = "";
	codeConfirm.value = '';
	isConfirming.value = true;
	step.value = 2;

	// extract group key
	try {
		const unwrapped = await CryptoUtils.unwrapShareRequest(
			CryptoUtils.base64urlToBytes(AuthService.deviceCredentials!.exchange_private_key),
			request.share_payload
		);
		shareRequest.value = request;
		groupKey.value = unwrapped.requestPayload.groupKey64;
		groupFingerprint.value = unwrapped.groupFingerprint;
		toProfile.value = unwrapped.requestPayload.toProfile;
		otherDeviceLocation.value = unwrapped.requestPayload.fromLocation || undefined;
	}
	catch (e) {
		console.error(e);
		confirmErrorMessage.value = 'Could not pair with device.';
		isConfirming.value = false;
		return;
	}

	isConfirming.value = false;
}

async function approveShare() {
	confirmErrorMessage.value = "";

	if (codeConfirm.value !== groupFingerprint.value) {
		confirmErrorMessage.value = "Invalid pairing code"
	}

	try {
		const location = await pullLocation();
		const { data } = await request.post(
			'/shares/approve-request/' + AuthService.deviceCredentials?.device_id + '/' + shareRequest.value!.to_device_id,
			location ? CryptoUtils.encryptLocation(
				CryptoUtils.base64urlToBytes(groupKey.value),
				location,
			) : null,
		);
		if (data.success) {
			doCompleteAndEdit(data.data);
		}
	}
	catch (e) {
		console.error(e);
		confirmErrorMessage.value = "Failed to accept sharing"
	}
}

const groupKey = ref('');
const groupFingerprint = ref('');
const codeConfirm = ref('');
const toProfile = ref<ProfileDetails>();
const otherDeviceLocation = ref<TimelineNode | null>();
const router = useRouter();

async function doCompleteAndEdit({ shareFromApprover, shareFromRequester }) {
	const otherDeviceId = mode.value === 'approve' ? shareRequest.value!.to_device_id : shareRequest.value!.from_device_id;
	const shareFromDevice = mode.value === 'approve' ? shareFromApprover : shareFromRequester;
	const shareToDevice = mode.value === 'approve' ? shareFromRequester : shareFromApprover;
	await useShareStore().saveNewShare(
		{
			deviceId: otherDeviceId,
			config: {
				groupKey: groupKey.value,
				profile: mode.value === 'approve' ? toProfile.value : shareFromPayload.value!.profile,
			},
			sharingTheirs: Boolean(shareToDevice),
			sharingMine: Boolean(shareFromDevice),
			timeline: otherDeviceLocation.value ? [otherDeviceLocation.value] : [],
		},
		shareFromDevice,
		shareToDevice,
	);
	mode.value = 'complete';
	// hold complete screen for a moment before moving to share edit
	setTimeout(async () => {
		drawerModal.value?.trigger()?.close();
		await wait(100);
		router.push('/selected/'+otherDeviceId);
	}, 1000);
}

</script>

<template>
    <DrawerModal ref="drawerModal" title="Pair with another device" width="28rem">
		<Stepper v-if="mode === 'approve'" :value="step">
			<StepPanels>
				<StepPanel :value="1">
					<div class="flex flex-column gap-4">
						<p>Share your location with this QR code:</p>
						<div class="square relative" style="width: 80%; margin: 0 auto">
							<QrCode v-if="shareFromPayload" :payload="JSON.stringify(shareFromPayload)" :class="{ 'opacity-50': pollTimedOut }">
								<template #center v-if="shareProfile">
									<ProfileAvatar :profile="useUserStore().profile" :size="5" />
								</template>
							</QrCode>
							<div class="absolute-full flex-center-all">
								<Message v-if="pollTimedOut" severity="warn">
									<div class="flex-row-center w-full">
										Code expired.
										<div class="flex-grow-1" />
										<Button text size="small" label="Refresh" @click="() => { updateShareInit(); startPolling() }" />
									</div>
								</Message>
							</div>
						</div>
						<label class="flex-row-center gap-2" for="shareProfile">
							<ToggleSwitch binary v-model="shareProfile" @change="updateShareInit" inputId="shareProfile" />
							<div>Include profile details</div>
						</label>
						<!-- Link sharing option -->
						<div class="border-top surface-border">
							<p class="text-sm text-color-secondary mb-2">Or share via link:</p>
							<div v-if="localLink" class="flex flex-column gap-2">
								<div class="flex flex-column gap-1">
									<small class="text-color-secondary">Link Code:</small>
									<div class="code-box">{{ localLink.code }}</div>
								</div>
								<div class="flex flex-column gap-1">
									<small class="text-color-secondary">Password (share with the other party):</small>
									<div class="code-box">{{ localLink.password }}</div>
								</div>
								<div class="flex-row-center gap-2 text-sm text-color-secondary">
									<Button text size="small" :icon="`pi pi-${showCopySuccess ? 'check' : 'share-alt'}`" :label="showCopySuccess ? 'Copied' : 'Share'" @click="shareLink" />
									<div class="flex-grow-1" />
									<Button text size="small" icon="pi pi-refresh" label="Refresh" @click="refreshLink" />
								</div>
							</div>
							<div v-else class="flex-col-center">
								<Button :loading="isGeneratingLink" outlined label="Generate share link" icon="pi pi-link" @click="generateAndSaveLink" />
							</div>
						</div>
						<div class="flex-column">
							<Button text icon="pi pi-qrcode" label="Scan a QR" @click="() => { endPolling(); mode = 'request'; makeRequestMode = 'qr'; }" />
							<Button text icon="pi pi-share-alt" label="Enter a code" @click="() => { endPolling(); mode = 'request'; makeRequestMode = 'link'; }" />
						</div>
					</div>
				</StepPanel>
				<StepPanel :value="2">
					<div class="flex flex-column gap-4 max-w-30rem mx-auto" v-if="toProfile">
						<div class="flex-col-center gap-2">
							<p>Sharing location to</p>
							<div class="flex-row-center gap-2 font-semibold text-2xl">
								<ProfileAvatar :profile="toProfile" :size="1.5" />
								<div>{{ toProfile.name }}</div>
							</div>
						</div>
						<p>Enter the pairing code from the other device:</p>
						<InputText v-model="codeConfirm" max="6" class="text-center" />
						<Message v-if="confirmErrorMessage" severity="warn">{{ confirmErrorMessage }}</Message>
						<Button label="Share location" icon="pi pi-check" :disabled="codeConfirm.length < 6" @click="approveShare" />
						<Button text label="Back" @click="step = 1" />
					</div>
				</StepPanel>
			</StepPanels>
		</Stepper>

		<Stepper v-if="mode === 'request'" :value="step">
			<StepPanels>
				<!-- SCAN SOMEONES QR -->
				<StepPanel :value="1">
					<div class="flex flex-column gap-4">
						<template v-if="makeRequestMode === 'qr'">
							<p>Scan a QR code to begin location sharing:</p>
							<QrScanner v-if="step === 1" @detect="handleInitCodes" :loading="isConfirming" />
						</template>
						<template v-else>
							<div class="flex flex-column gap-1">
								<label for="linkCode">Share Code</label>
								<InputText 
									id="linkCode" 
									v-model="linkCodeInput" 
									placeholder="123456"
									class="text-center font-semibold"
									style="font-family: monospace !important"
									@keyup.enter="handleLinkInput"
								/>
							</div>
							<div class="flex flex-column gap-1">
								<label for="linkPassword">Password</label>
								<InputText 
									id="linkPassword" 
									:value="linkPasswordInput"
									@input="formatPasswordInput"
									type="text"
									placeholder="XXXX-XXXX-XXXX" 
									class="text-center font-semibold"
									style="font-family: monospace !important"
									maxlength="14"
									@keyup.enter="handleLinkInput"
								/>
							</div>
							<Message v-if="linkFetchError" severity="warn">{{ linkFetchError }}</Message>
						</template>
						<label class="flex-row-center gap-2" for="reciprocateShare">
							<ToggleSwitch binary v-model="reciprocateShare" @change="updateShareInit" inputId="reciprocateShare" />
							<div>Share my location as well</div>
						</label>
						<Message v-if="confirmErrorMessage" severity="warn">{{ confirmErrorMessage }}</Message>
						<div class="flex-column">
							<Button v-if="makeRequestMode === 'link'" label="Load Link" icon="pi pi-search" :disabled="!linkCodeInput.trim() || !linkPasswordInput.trim()" @click="handleLinkInput" />
							<Button text label="Back" @click="mode = 'approve'" />
						</div>
					</div>
				</StepPanel>
				<StepPanel :value="2">
					<div v-if="shareFromPayload && shareRequest" class="flex flex-column gap-4">
						<div class="flex-col-center gap-2">
							<p>Requesting location from</p>
							<div class="flex-row-center gap-2 font-semibold text-2xl">
								<ProfileAvatar :profile="shareFromPayload.profile" :size="1.5" />
								<div>{{ shareFromPayload.profile?.name || "New device" }}</div>
							</div>
						</div>
						<p>Pairing code:</p>
						<div class="code-box">{{ groupFingerprint }}</div>
						<div v-if="pollingStart" class="flex-center-all gap-2">
							<i class="pi pi-spin pi-spinner" />
							<div>Waiting for approval...</div>
						</div>
						<Message v-else-if="pollTimedOut" severity="warn">Share request was not accepted</Message>
						<Button text label="Back" @click="step = 1" />
					</div>
				</StepPanel>
			</StepPanels>
		</Stepper>

		<div v-if="mode === 'complete'">
			<div class="flex flex-col-center gap-4 max-w-30rem mx-auto mt-2 mb-5">
				<img src="/app/assets/share-complete.png" class="w-8rem mx-auto" />
				<h2>Share complete!</h2>
			</div>
		</div>
    </DrawerModal>
</template>

<style scoped>
.code-box {
	background: #eeee;
	border: 1px solid #ddd;
	border-radius: 0.5rem;
	padding: 0.5rem;
	text-align: center;
	font-family: monospace;
	font-weight: bold;
	font-size: larger;
}
</style>
