import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { deviceLog } from '@core/utils/miscUtils';
import { CapacitorUpdater, type CurrentBundleResult } from '@capgo/capacitor-updater';

export const useAppStore = defineStore('app', () => {
	// App version info (injected by native layer on Android)
	const appVersions = ref<CurrentBundleResult>();
	
	async function loadVersions() {
		const info = await CapacitorUpdater.current();
		deviceLog("APP VERSIONS", info)
		appVersions.value = info || undefined;
		return info;
	};

	return {
		loadVersions,
		appVersions,
	}
})
