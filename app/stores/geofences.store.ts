import { ref } from 'vue'
import { defineStore } from 'pinia'
import { StorageKeys, StorageService } from '@/services/StorageService';
import type { Geofence, HydratedShare, TimelineNode } from '@core/models/LocationShare';
import { CryptoUtils } from '@core/utils/crypto';
import { useRouter } from 'vue-router';
import { reverseGeocode } from '@/utils/reverseGeocode';
import { useShareStore } from './shares.store';
import { distanceInMeters, type Coords } from '@core/utils/geoUtils';

export type AlertConfig = {
	geofence_id: string,
	/**
	 * If set, leaving the first place starts tracking them until they reach the destination
	 */
	destinations: Array<{
		// TODO how to know if someone is leaving this place but NOT going to the destination?
		// Allow UI to cancel destination
		geofence_id: string,
		// potentially log various routes from A to B.
		// If there is a route, following it will trigger the destination
		// If there are multiple, it will detect which is being followed
		routes: Array<{
			/** If there are multiple routes a name will help identify them */
			name?: string,
			/**
			 * Describes the path as computed between waypoints with various settings
			 * The very first in the list uses the alert fence as its starting point
			 */
			segments: Array<{
				startingWaypoint?: Coords,
				useStraightToNext?: boolean,
				pathToNext: Array<Coords>,
			}>,
		}>,
	}>,
}

export const useGeofenceStore = defineStore('Geofence', () => {
	const router = useRouter();
	
	const geofences = ref<Record<string, Geofence>>({});
	const alerts = ref<Record<string, Array<AlertConfig>>>({}); // deviceId -> AlertConfig
	const isLoading = ref(true);
	const editingGeofence = ref<Geofence>();

	const loadGeofences = async () => {
		isLoading.value = true;
		try {
			geofences.value = await StorageService.get(StorageKeys.GEOFENCES) || {};
			alerts.value = await StorageService.get(StorageKeys.ALERTS) || { EVERYONE: [] };
		}
		catch (e) {
			console.log('ERROR LOADING GeofenceS')
			console.log(e);
		}
		finally {
			isLoading.value = false;
		}
	};

	async function upsertGeofence(newData: Partial<Geofence>) {
		let geofenceId = newData.geofence_id;
		if (!geofenceId) {
			geofenceId = String(Math.floor(Math.random() * 1000000000000));
		}
		newData.geofence_id = geofenceId;
		geofences.value[geofenceId] = newData as Geofence;
		await StorageService.set(StorageKeys.GEOFENCES, geofences.value);
		editingGeofence.value = undefined;
	};

	async function saveAlerts() {
		await StorageService.set(StorageKeys.ALERTS, alerts.value);
	};

	async function getLocationName(node?: TimelineNode, deviceId?: string) {
		if (!node) return 'Unknown';

		// find a fence within range
		for (const fence of Object.values(geofences.value)) {
			const pointDistance = distanceInMeters(node.latitude, node.longitude, fence.latitude, fence.longitude);
			if (pointDistance < (node.accuracy || 0) + fence.radius_m) {
				return fence.name;
			}
		}

		if (node.cityString) return node.cityString;
		const address = await reverseGeocode(node);
		const formatted = address?.format(['town', 'village', 'city'], 'state');
		if (formatted && deviceId) {
			// save for future
			useShareStore().writeLocationCityString(deviceId, node.timestamp, formatted);
		}
		return formatted;
	}

	return {
		geofences,
		isLoading,
		loadGeofences,
		editingGeofence,

		startEdit(fence: Geofence) {
			editingGeofence.value = fence;
			router.push('/fence');
		},
		cancelEdit() {
			editingGeofence.value = undefined;
			router.back();
		},
		upsertGeofence,

		getDeviceAlerts(deviceId: string) {
			// const everyoneAlerts = alerts.value['EVERYONE'] || [];
			return alerts.value[deviceId] || [];
		},

		getFenceAlerts(geofenceId: string) {
			return {
				// isEveryone: alerts.value['EVERYONE']?.some(alert => alert.geofence_id === geofenceId),
				devices: Array.from(Object.entries(alerts.value)).filter(([id, alerts]) => alerts.some(alerts => alerts.geofence_id === geofenceId))
			}
		},

		// async toggleAlertEveryone(geofenceId: string) {
		// 	const isOn = alerts.value['EVERYONE']?.some(alert => alert.geofence_id === geofenceId);
		// 	if (isOn) {
		// 		// remove
		// 		alerts.value['EVERYONE'] = alerts.value['EVERYONE'].filter(alert => alert.geofence_id !== geofenceId);
		// 		await saveAlerts();
		// 	}
		// 	else {
		// 		// add
		// 		alerts.value['EVERYONE'] = [...(alerts.value['EVERYONE'] || []), { geofence_id: geofenceId }]
		// 		await saveAlerts();
		// 	}
		// },

		async toggleDeviceAlert(deviceId: string, geofenceId: string) {
			if (!alerts.value[deviceId]) alerts.value[deviceId] = [];
			const isOn = alerts.value[deviceId].some(alert => alert.geofence_id === geofenceId);
			if (isOn) {
				// remove
				alerts.value[deviceId] = alerts.value[deviceId].filter(alert => alert.geofence_id !== geofenceId);
				await saveAlerts();
			}
			else {
				// add
				alerts.value[deviceId] = alerts.value[deviceId].concat({ geofence_id: geofenceId, destinations: [] })
				await saveAlerts();
			}
		},

		async updateAlert(deviceId: string, alert: AlertConfig) {
			const existingIdx = alerts.value[deviceId].findIndex(a => a.geofence_id === alert.geofence_id);
			if (existingIdx > -1) {
				// update
				alerts.value[deviceId][existingIdx] = alert;
				await saveAlerts();
			}
			else {
				// add
				alerts.value[deviceId] = alerts.value[deviceId].concat(alert);
				await saveAlerts();
			}
		},

		getLocationName,
	};
});
