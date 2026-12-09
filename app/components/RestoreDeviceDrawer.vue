<script setup lang="ts">
import { ref } from 'vue';
import JSZip from 'jszip';
import DrawerModal from './utils/DrawerModal.vue';
import Button from 'primevue/button';
import InputText from 'primevue/inputtext';
import { StorageService } from '@/services/StorageService.js';
import { CryptoUtils } from '@core/utils/crypto.js';
import { deviceLog } from '@core/utils/miscUtils.js';
import { useToast } from './utils/Toast.vue';
import { Capacitor } from '@capacitor/core';

const drawerModal = ref<InstanceType<typeof DrawerModal> | null>(null);

// Local binding to avoid immediately updating settings during interaction
const passwordRef = ref<string>('');
const backupFile = ref<{ created_at_iso: string, encryptedData: string } | null>(null);
const backupDate = ref<string>('');
const isRestoring = ref(false);
const isOpening = ref(false);

function open() {
	console.log("open")
	drawerModal.value?.trigger()?.open();
}

defineExpose({ open });


function formatPasswordInput(event: Event) {
	const input = event.target as HTMLInputElement;
	const raw = input.value.replace(/-/g, ''); // silently strip dashes
	// Auto-format with dashes every 4 chars: XXXX-XXXX-XXXX
	passwordRef.value = raw.replace(/(.{4})/g, '$1-').replace(/-$/, '').toUpperCase();
}


async function restoreData() {
	if (!backupFile.value || !passwordRef.value) return;
	isRestoring.value = true;
	try {
		const backupData = await CryptoUtils.decryptWithPassword(backupFile.value.encryptedData, passwordRef.value) as any;
		deviceLog(backupData);
		await StorageService.loadFromBackup(backupData);
		useToast().add({
			tone: 'success',
			title: 'Backup restored successfully. Please restart the app.',
			duration: 10000,
		});
		drawerModal.value?.trigger()?.close();
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		deviceLog('Restore failed:', message);
		useToast().add({
			tone: 'error',
			title: 'Restore failed — wrong password or corrupted backup.'
		});
	} finally {
		isRestoring.value = false;
	}
}

async function openFile(file: File) {
	isOpening.value = true;
	try {
		const arrayBuffer = await file.arrayBuffer();
		const zip = await JSZip.loadAsync(arrayBuffer);
		const backupJson = await zip.file('backup.json')?.async('string');
		
		if (!backupJson) {
			throw new Error('Invalid backup: missing backup.json');
		}

		const parsed = JSON.parse(backupJson);
		backupFile.value = {
			created_at_iso: parsed.created_at_iso,
			encryptedData: parsed.encryptedData,
		};
		backupDate.value = new Date(parsed.created_at_iso).toLocaleString();
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		deviceLog('File open failed:', message);
		useToast().add({
			tone: 'error',
			title: 'Failed to open file.'
		});
		backupFile.value = null;
		backupDate.value = '';
	} finally {
		isOpening.value = false;
	}
}

</script>

<template>
	<DrawerModal ref="drawerModal" title="Restore device data" width="28rem" destroyOnClose>
		<div class="settings-container flex flex-column gap-4">
			<p>You may restore device data from a backup file you have created previously.</p>
			<p class="text-danger font-semibold">⚠️ This will completely replace any data already stored on this device.</p>

			<div class="flex-column gap-2">
				<label for="chooseFile" class="cursor-pointer">
					<div
						class="p-button p-button-outlined"
						outlined
					>
						<i :class="isOpening ? 'pi pi-spin pi-spinner' : 'pi pi-file'" />
						<div>{{ isOpening ? 'Loading...' : 'Choose file' }} </div>
				</div>
					<input type="file" hidden accept=".zip" @change="(e: any) => openFile(e.target.files[0])" id="chooseFile"></input>
				</label>

				<div v-if="backupFile" class="flex-column gap-3">
					<div class="text-sm text-color-secondary">Backup from: <span class="text-color-secondary font-semibold">{{ backupDate }}</span></div>

					<div class="flex-column gap-1">
						<label for="restorePassword">Decryption password</label>
						<InputText 
							id="linkPassword" 
							:value="passwordRef"
							@input="formatPasswordInput"
							type="text"
							placeholder="XXXX-XXXX-XXXX" 
							class="text-center font-semibold"
							style="font-family: monospace !important"
							maxlength="14"
						/>
					</div>

					<Button
						:icon="isRestoring ? 'pi pi-spin pi-spinner' : 'pi pi-upload'"
						:label="isRestoring ? 'Restoring...' : 'Restore data'"
						:disabled="isRestoring || !passwordRef"
						@click="restoreData"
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
