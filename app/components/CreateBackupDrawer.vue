<script setup lang="ts">
import { ref } from 'vue';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import JSZip from 'jszip';
import DrawerModal from './utils/DrawerModal.vue';
import Button from 'primevue/button';
import { StorageService } from '@/services/StorageService.js';
import { CryptoUtils } from '@core/utils/crypto.js';
import { deviceLog } from '@core/utils/miscUtils.js';
import { useToast } from './utils/Toast.vue';

const drawerModal = ref<InstanceType<typeof DrawerModal> | null>(null);

// Local binding to avoid immediately updating settings during interaction
const passwordRef = ref<string>();
const backupFile = ref<{ created_at_iso: string, encryptedData: string } | null>(null);
const isPreparing = ref(false);
const isDownloading = ref(false);

function open() {
	drawerModal.value?.trigger()?.open();
}

defineExpose({ open });

async function createBackupFile() {
	const backupData = await StorageService.extractAllData();
	const { password, encrypted } = CryptoUtils.encryptWithPassword(backupData);
	passwordRef.value = password;
	backupFile.value = {
		created_at_iso: new Date().toISOString(),
		encryptedData: encrypted,
	};
}

async function download() {
	if (!backupFile.value || !passwordRef.value) return;
	isDownloading.value = true;
	try {
		const zip = new JSZip();
		const timestamp = backupFile.value.created_at_iso.replace(/[:.]/g, '-');
		const filename = `beacon-backup-${timestamp}.zip`;

		zip.file('backup.json', JSON.stringify({
			created_at_iso: backupFile.value.created_at_iso,
			encryptedData: backupFile.value.encryptedData,
		}, null, 2));

		const blob = await zip.generateAsync({ type: 'blob' });

		if (Capacitor.isNativePlatform()) {
			// Capacitor Filesystem.writeFile requires:
			// - directory: one of the predefined Directory enums
			// - data: base64-encoded string (not blob)
			// - path: just the filename (no arbitrary paths)
			const base64 = await blobToBase64(blob);
			await Filesystem.writeFile({
				path: filename,
				data: base64,
				directory: Directory.Documents,
			});

			useToast().add({
				tone: 'success',
				title: 'Backup saved to Documents folder!'
			});
		} else {
			// On web, trigger a direct browser download
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url;
			a.download = filename;
			document.body.appendChild(a);
			a.click();
			document.body.removeChild(a);
			URL.revokeObjectURL(url);
		}
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		deviceLog('Backup download failed:', message);
		useToast().add({
			tone: 'error',
			title: 'Failed to create backup file.',
			message: ' Check logs for details.',
		});
	} finally {
		isDownloading.value = false;
	}
}

function blobToBase64(blob: Blob): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onloadend = () => {
			const result = reader.result as string;
			// Remove the data URL prefix (e.g. "data:application/zip;base64,")
			resolve(result.split(',')[1]);
		};
		reader.onerror = reject;
		reader.readAsDataURL(blob);
	});
}

</script>

<template>
	<DrawerModal ref="drawerModal" title="Backup device data" width="28rem" destroyOnClose>
		<div class="settings-container flex flex-column gap-4">
			<p>You may export a password-protected backup of the data on this device. This will allow you to restore the data later if you need to switch devices or uninstall the app.</p>
			<p>⚠️ The backup will contain your private encryption keys and the tracking history for all linked devices!</p>
			<p>Save the password for the backup in a secure place: it will not be shown again.</p>

			<div class="flex-column gap-2">
				<Button
					v-if="!backupFile"
					:icon="isPreparing ? 'pi pi-spin pi-spinner' : ''"
					:label="isPreparing ? 'Preparing backup…' : 'Prepare backup'"
					:disabled="isPreparing"
					@click="createBackupFile"
				/>
				<div v-if="backupFile" class="flex-column gap-2">
					<div class="flex-column">
						Your password:
						<div class="code-box">{{ passwordRef }}</div>
					</div>
					<Button
						:icon="isDownloading ? 'pi pi-spin pi-spinner' : 'pi pi-download'"
						:label="isDownloading ? 'Downloading…' : 'Download backup'"
						:disabled="isDownloading"
						@click="download"
					/>
				</div>
			</div>
		</div>
	</DrawerModal>
</template>

<style scoped>
.code-box {
	background: #eeee;
	border: 1px solid #ddd;
	border-radius: 0.5rem;
	padding: 1rem 1rem 1rem;
	text-align: center;
	font-family: monospace;
	font-weight: bold;
	font-size: larger;
}
</style>
