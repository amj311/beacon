
<script setup lang="ts">
import { ref, computed, onMounted, watch, nextTick, onUnmounted } from 'vue';
// import UpsertLocationShareModal from '@/components/UpsertLocationShareModal.vue';
import Button from 'primevue/button';
import { useUserStore } from '@/stores/user.store';
import { useShareStore } from '@/stores/shares.store';
import DrawerModal from '@/components/utils/DrawerModal.vue';
import ProfileAvatar from '@/components/ProfileAvatar.vue';
import { onBeforeRouteLeave, useRouter } from 'vue-router';
import { useMapStore } from '@/stores/map.store';
import Async from '@/components/utils/Async.vue';
import { jsonCopy, wait } from '@core/utils/miscUtils';
import type { Geofence } from '@core/models/LocationShare';
import { ago } from '@core/utils/timeUtils';
import { useGeofenceStore, type AlertConfig } from '@/stores/geofences.store';
import { usePrompt } from '@/components/utils/PromptModal.vue';
import { useToast } from '@/components/utils/Toast.vue';
import Icon from '@/components/utils/Icon.vue';
import axios from 'axios';
import L from 'leaflet';
import { distanceInMeters, geometricCenter, getPathBetweenWaypoints, type Coords } from '@core/utils/geoUtils';
import CollapseList from '@/components/utils/CollapseList.vue';

const router = useRouter();
const shareDeviceId = computed(() => router.currentRoute.value?.params.share_id as string);
const share = computed(() => useShareStore().sharedToDevice.find(s => s.deviceId === shareDeviceId.value));

const deviceAlerts = ref([] as Array<AlertConfig>);
function loadDeviceAlerts() {
	if (share.value?.deviceId) {
		deviceAlerts.value = useGeofenceStore().getDeviceAlerts(share.value.deviceId);
	}
}

// in/out animation
const isOnRoute = ref(false);
onMounted(async () => {
	await nextTick();
	await wait(100);
	isOnRoute.value = true;

	useMapStore().setHandler({
		onClick() {
			useMapStore().selectShare(null);
			router.push('/');
		}
	})
	loadDeviceAlerts();
});

onBeforeRouteLeave(async (newRoute) => {
	isOnRoute.value = false;
	await wait(300);

	useMapStore().clearHandler();
	routesLayer.remove();
})

onUnmounted(() => {
	routesLayer.remove();
})


const expanded = ref(false);

const addAlertDrawer = ref<InstanceType<typeof DrawerModal>>();
const pickDestinationDrawer = ref<InstanceType<typeof DrawerModal>>();

function startAddAlert() {
	if (Object.keys(useGeofenceStore().geofences).length === 0) {
		router.push('fence')
	}
	else {
		addAlertDrawer.value?.trigger()?.open();
	}
}

async function doAddAlert(fence: Geofence) {
	await useGeofenceStore().toggleDeviceAlert(share.value!.deviceId, fence.geofence_id);
	loadDeviceAlerts();
	addAlertDrawer.value?.trigger()?.close();
}

async function removeAlert(geofence_id: string) {
	await useGeofenceStore().toggleDeviceAlert(share.value!.deviceId, geofence_id);
	loadDeviceAlerts();
}

function newFence() {
	console.log("pushed")
	router.push('/fence');
}

async function deleteConnection() {
	const doIt = await usePrompt().delete({
		message: "Deleting a connection between devices is irrecoverable. All data for the connection will be deleted from your device and your no location will no longer be shared. Are you sure you want to continue?"
	})
	if (!doIt) return;

	try {
		await useShareStore().revokeShare(share.value!.deviceId);
		useToast().add({ tone: 'success', title: 'Success', message: 'Connection deleted successfully' });
		router.push('/');
	}
	catch (e) {
		useToast().add({ tone: 'error', title: 'Error', message: 'Failed to delete connection' });
		console.error(e);
	}
}

const editingAlert = ref<AlertConfig>();
async function pickAlertDestination(alert: AlertConfig) {
	editingAlert.value = alert;
	pickDestinationDrawer.value?.trigger()?.open();
}
async function setAlertDestination(fence: Geofence) {
	if (!editingAlert.value) return;
	editingAlert.value.destinations.push({
		geofence_id: fence.geofence_id,
		routes: [],
	});
	pickDestinationDrawer.value?.trigger()?.close();
}

const draftDestination = ref<AlertConfig['destinations'][0]>();
/** 1-based index: 0 is unset */
const editingSegmentNum = ref(0);
const editingSegment = computed(() => draftDestination.value?.routes[0]?.segments[editingSegmentNum.value - 1]);
const editingWaypoint = ref(false);
const selectedSegmentAt = ref<Coords>();

function selectSegment(idx_0: number) {
	editingSegmentNum.value = idx_0 + 1;
	editingWaypoint.value = false;
}

function selectWaypoint(idx_0: number) {
	editingSegmentNum.value = idx_0 + 1;
	editingWaypoint.value = true;
}

let routesLayer = L.layerGroup();

async function enterEditDestination(alert: AlertConfig, destination: typeof alert['destinations'][0]) {
	editingAlert.value = alert;
	draftDestination.value = jsonCopy(destination);
	useMapStore().map?.map?.fitBounds([
		[useGeofenceStore().geofences[alert.geofence_id].latitude, useGeofenceStore().geofences[alert.geofence_id].longitude],
		[useGeofenceStore().geofences[destination.geofence_id].latitude, useGeofenceStore().geofences[destination.geofence_id].longitude],
	]);
	useMapStore().setHandler({
		onClick(e) {
		}
	})
	const startFence = useGeofenceStore().geofences[alert.geofence_id];
	const endFence = useGeofenceStore().geofences[destination.geofence_id];
	// load initial route
	if (!draftDestination.value.routes.length) {
		const { path, isDrivingPath: success } = await drivingPathOrStraight([startFence, endFence]);
		draftDestination.value.routes = [{
			name: '',
			segments: [{
				pathToNext: path,
				useStraightToNext: !success,
			}]
		}]
	}
}

const loadingDrivingRoute = ref(false);
async function drivingPathOrStraight(waypoints: Array<Coords>, useStraight = false) {
	loadingDrivingRoute.value = true;

	let finalPath = waypoints;

	if (!useStraight) {
		try {
			const path = await getPathBetweenWaypoints(waypoints);
			if (!path) {
				throw new Error("Failed to compute path")
			}
			finalPath = path;
		}
		catch (e) {
			useToast().add({
				tone: 'error',
				title: 'Could not compute path'
			})
		}
	}

	loadingDrivingRoute.value = false;
	return {
		isDrivingPath: finalPath !== waypoints,
		path: finalPath,
	}
}

function removeSegmentDrivingPath() {
	if (!draftDestination.value || !editingAlert.value || !editingSegmentNum.value || !editingSegment.value) return;
	const { startingPoint, endingPoint } = getSegmentEnds(editingSegmentNum.value - 1);
	// build straight path
	draftDestination.value.routes[0].segments[editingSegmentNum.value - 1].useStraightToNext = true;
	draftDestination.value.routes[0].segments[editingSegmentNum.value - 1].pathToNext = [
		{ latitude: startingPoint.latitude, longitude: startingPoint.longitude },
		{ latitude: endingPoint.latitude, longitude: endingPoint.longitude },
	];
}

async function setSegmentDrivingPath() {
	if (!draftDestination.value || !editingAlert.value || !editingSegmentNum.value || !editingSegment.value) return;
	const { startingPoint, endingPoint } = getSegmentEnds(editingSegmentNum.value - 1);

	// compute driving path
	const { path, isDrivingPath: success } = await drivingPathOrStraight([startingPoint, endingPoint]);
	draftDestination.value.routes[0].segments[editingSegmentNum.value - 1].useStraightToNext = !success;
	draftDestination.value.routes[0].segments[editingSegmentNum.value - 1].pathToNext = path;
}

function getSegmentEnds(idx_0: number) {
	if (!draftDestination.value || !editingAlert.value) throw new Error("Don't call thi without selected segment");
	const thisSegment = draftDestination.value.routes[0].segments[idx_0];
	const nextSegment = draftDestination.value.routes[0].segments[idx_0 + 1];
	const startingPoint = thisSegment.startingWaypoint || useGeofenceStore().geofences[editingAlert.value.geofence_id];
	const endingPoint = nextSegment?.startingWaypoint || useGeofenceStore().geofences[draftDestination.value.geofence_id];
	return { startingPoint, endingPoint }
}

// create two segments from the prior split down the middle
function splitSegment() {
	if (!draftDestination.value || !editingAlert.value || !editingSegmentNum.value || !editingSegment.value) return;

	console.log("SPLITTING!!!")
	console.log(editingSegment.value);
	let splitIdx = Math.floor((editingSegment.value.pathToNext.length - 1) / 2);
	let splitPoint: Coords = editingSegment.value.pathToNext[splitIdx];

	// path is a straight line: compute the middle of it
	if (splitIdx === 0) {
		const { startingPoint, endingPoint } = getSegmentEnds(editingSegmentNum.value - 1);
		// BUG: works except for over lat/lon boundaries
		const deltaLat = endingPoint.latitude - startingPoint.latitude;
		const deltaLon = endingPoint.longitude - startingPoint.longitude;
		splitPoint = {
			latitude: startingPoint.latitude + (deltaLat / 2),
			longitude: startingPoint.longitude + (deltaLon / 2),
		}
	}
	// try to split closest to where the user clicked for continuity
	else if (selectedSegmentAt.value) {
		// perform a binary search along the path to find the closest point to new point
		let upperBound = editingSegment.value.pathToNext.length - 1;
		let lowerBound = 0;

		while (true) {
			console.log({splitIdx, upperBound, lowerBound})
			if (upperBound - lowerBound <= 1) {
				break;
			}

			splitIdx = Math.floor(lowerBound + (upperBound - lowerBound) / 2);
			const lowerIdx = Math.floor(lowerBound + (splitIdx - lowerBound) / 2);
			const lowerPoint = editingSegment.value.pathToNext[lowerIdx];
			const lowerDist = distanceInMeters(lowerPoint.latitude, lowerPoint.longitude, selectedSegmentAt.value.latitude, selectedSegmentAt.value.longitude);
			const higherIdx = Math.floor(splitIdx + (upperBound - splitIdx) / 2);
			const higherPoint = editingSegment.value.pathToNext[higherIdx];
			const higherDist = distanceInMeters(higherPoint.latitude, higherPoint.longitude, selectedSegmentAt.value.latitude, selectedSegmentAt.value.longitude);

			if (lowerDist < higherDist) {
				upperBound = splitIdx;
			}
			else if (higherDist < lowerDist) {
				lowerBound = splitIdx;
			}
			else throw new Error("What does equidistant mean???")
		}

		splitPoint = editingSegment.value.pathToNext[splitIdx];
	}

	console.log({ middleIdx: splitIdx, splitPoint });

	const firstSegment = {
		startingWaypoint: editingSegment.value.startingWaypoint,
		useStraightToNext: editingSegment.value.useStraightToNext,
		// all of the original path before midpoint, plus midpoint
		// if straight line it becomes path[0] + midpoint
		pathToNext: editingSegment.value.pathToNext.slice(0, splitIdx || 1).concat(splitPoint),
	};

	const lastSegment = {
		startingWaypoint: splitPoint,
		useStraightToNext: editingSegment.value.useStraightToNext,
		// midpoint plus all all of the original path after midpoint
		// if straight line it becomes midpoint + path[end]
		pathToNext: [splitPoint].concat(editingSegment.value.pathToNext.slice(splitIdx + 1)),
	};

	console.log({ firstSegment, lastSegment });

	console.log(draftDestination.value.routes[0].segments);

	draftDestination.value.routes[0].segments.splice(
		editingSegmentNum.value - 1,
		1,
		firstSegment,
		lastSegment,
	)

	selectWaypoint(editingSegmentNum.value);
	console.log(draftDestination.value.routes[0].segments);
}


function handleSegmentClick(e, idx) {
	// e is Leaflet click event
	selectedSegmentAt.value = {
		latitude: e.latlng.lat,
		longitude: e.latlng.lng,
	}
	selectSegment(idx);
}


async function handleWaypointDragEnd(e: any) {
	// e is Leaflet dragend event
	const newCoords: Coords = {
		latitude: e.target._latlng.lat,
		longitude: e.target._latlng.lng,
	}

	if (!draftDestination.value || !editingAlert.value || !editingSegmentNum.value || !editingSegment.value) return;

	// recompute the paths of the segments before and after waypoint
	// There should always be a segment before because the first segment doesn't get a waypoint
	// The path of the waypoints segment is the path following it
	const segmentBeforeIdx = editingSegmentNum.value - 2;
	const { startingPoint: pathBeforeStart } = getSegmentEnds(segmentBeforeIdx);
	const { path: newPathBefore } = await drivingPathOrStraight([pathBeforeStart, newCoords]);
	const { endingPoint: pathAfterEnd } = getSegmentEnds(editingSegmentNum.value - 1);
	const { path: newPathAfter } = await drivingPathOrStraight([newCoords, pathAfterEnd]);

	draftDestination.value.routes[0].segments[segmentBeforeIdx].pathToNext = newPathBefore;
	draftDestination.value.routes[0].segments[editingSegmentNum.value - 1].pathToNext = newPathAfter;
	draftDestination.value.routes[0].segments[editingSegmentNum.value - 1].startingWaypoint = newCoords;
}

/** Absorbs the waypoints segment into the prior segment, computing a new path to the next segment */
async function removeWaypoint() {
	if (!draftDestination.value || !editingAlert.value || !editingSegmentNum.value || !editingSegment.value) return;

	// recompute the paths of the segments before and after waypoint
	// There should always be a segment before because the first segment doesn't get a waypoint
	// The path of the waypoints segment is the path following it
	const segmentBeforeIdx = editingSegmentNum.value - 2;
	const { startingPoint: pathBeforeStart } = getSegmentEnds(segmentBeforeIdx);
	const { endingPoint: pathAfterEnd } = getSegmentEnds(editingSegmentNum.value - 1);
	const { path: newPathThrough } = await drivingPathOrStraight([pathBeforeStart, pathAfterEnd], editingSegment.value.useStraightToNext);

	draftDestination.value.routes[0].segments[segmentBeforeIdx].pathToNext = newPathThrough;
	draftDestination.value.routes[0].segments.splice(editingSegmentNum.value - 1, 1);
	selectSegment(editingSegmentNum.value - 2);
}

// Draw DRAFT destination route
watch(() => [draftDestination.value, editingSegmentNum.value, editingWaypoint.value], () => {
	routesLayer.remove();
	routesLayer = L.layerGroup();

	if (!draftDestination.value || !editingAlert.value) return;

	// draw routes
	// HACK: assume only one route for now
	for (const route of draftDestination.value.routes.slice(0,1)) {
		console.log(route);
		// const routePath: Array<Coords> = [];
		for (const [idx, segment] of route.segments.entries()) {
			const isSelectedSegment = editingSegmentNum.value === idx + 1;
			const isLineSelected = isSelectedSegment && editingWaypoint.value === false;
			const isWaypointSelected = isSelectedSegment && editingWaypoint.value === true;

			const segmentPath = segment.pathToNext.map(({latitude, longitude}) => ([latitude, longitude])).reverse();
			// routePath.push(...segmentPath);
			// draw segment line
			let line = new L.Polyline(
				segmentPath as any,
				{
					className: `route-segment ${ isLineSelected ? 'selected' : ''}`,
				}
			);
			line.addTo(routesLayer);
			// draw large area for selection
			let selectionLine = new L.Polyline(
				segmentPath as any,
				{
					weight: 30,
					color: 'transparent',
				}
			);
			selectionLine.addEventListener('click', (e) => handleSegmentClick(e, idx));
			selectionLine.addTo(routesLayer);
			// draw waypoint handle
			if (segment.startingWaypoint) {
				const waypointCircle = L.circleMarker(
					[segment.startingWaypoint.latitude, segment.startingWaypoint.longitude],
					{
						className: `route-waypoint ${ isWaypointSelected ? 'selected' : ''}`,
						fillColor: '#fff',
						fillOpacity: 1,
						radius: isWaypointSelected ? 10 : 8,
					}
				)
				waypointCircle.addEventListener('click', () => selectWaypoint(idx));
				waypointCircle.addTo(routesLayer);

				if (isWaypointSelected) {
					const draggingHandle = L.marker(
						[segment.startingWaypoint.latitude, segment.startingWaypoint.longitude],
						{
							draggable: true,
						}
					);
					// drag waypoint
					draggingHandle.addEventListener('dragend', handleWaypointDragEnd)
					draggingHandle.addTo(routesLayer);
				}
			}
		}
		// let line = new L.Polyline(routePath.map(({latitude, longitude}) => ([latitude, longitude])));
		// line.addTo(routesLayer);
	}
	useMapStore().map!.addLayer(routesLayer);
}, { deep: true, immediate: true })

async function saveDestinationEdit() {
	editingAlert.value!.destinations = [draftDestination.value!];
	await useGeofenceStore().updateAlert(share.value!.deviceId, editingAlert.value!);
	endDestinationEdit();
}

function endDestinationEdit() {
	editingAlert.value = undefined;
	draftDestination.value = undefined;
	editingSegmentNum.value = 0;
	useMapStore().setHandler({
		onClick() {
			useMapStore().selectShare(null);
			router.push('/');
		}
	})
}

const showMainCard = computed(() => !isOnRoute.value || draftDestination.value);


watch(() => share.value?.lastPos, (coords) => {
	if (coords) {
		useMapStore().selectShare(shareDeviceId.value);
		if (!editingAlert.value) useMapStore().centerOn(coords);
	}
}, { deep: true, immediate: true })

</script>


<template>
	<div class="card-wrapper" :class="{ isIn: !showMainCard, expanded }" v-if="share">
		<!-- top -->
		<div
			class="flex-row-center gap-2 w-full"
			@click="expanded = true"
		>
			<ProfileAvatar :profile="share.config.profile" :size="3.3" />
			<div class="flex-column align-items-start flex-grow-1">
				<div class="flex-row-center w-full">
					<div class="text-xl font-medium">{{ share.config.profile?.name || "Device: " + share.deviceId.split("-")[0] }}</div>
					<div class="flex-grow-1" />
					<Button icon="pi pi-pencil" text severity="secondary" @click.stop="() => useShareStore().beginEditShare(share?.deviceId)" />
					<Button v-if="!expanded" icon="pi pi-chevron-up" text severity="secondary" @click="expanded = true" />
					<Button v-else icon="pi pi-chevron-down" text severity="secondary" @click.stop="expanded = false" />
				</div>
				<div class="flex-row-center text-sm gap-2" v-if="share.lastPos">
					<Async :load="() => useGeofenceStore().getLocationName(share?.lastPos)" errorText="Unknown" />
					{{ ago(share.lastPos.timestamp) }}
				</div>
			</div>
		</div>

		<!-- body -->
		<div class="collapse-body flex-column gap-4">
			
			<div class="flex-column gap-2">
				<h3 class="flex-row-center gap-2">
					<i class="pi pi-map" />
					Timeline
				</h3>

				<div v-for="node of share.timeline.slice().reverse().slice(0,5)" class="flex justify-content-between">
					<Async :load="() => useGeofenceStore().getLocationName(node)" errorText="Unknown" />
					<span>{{ ago(node.timestamp) }}</span>
				</div>
				<div v-if="share.timeline.length === 0">
					No location history for this device
				</div>
			</div>


			<div class="flex-column gap-2">
				<h3 class="flex-row-center gap-2">
					<i class="pi pi-bell" />
					Alerts
				</h3>

				<div>
					<template v-for="alert of deviceAlerts" >
						<div class="flex-row-center">
							{{  useGeofenceStore().geofences[alert.geofence_id].name }}
							<!-- {{  alert }} -->
							<!-- <span v-if="alert.isEveryone" class="text-400">&nbsp;&nbsp;All devices</span> -->
							
							<div class="flex-grow-1" />
							<Button v-if="!alert.destinations.length" outlined severity="secondary" size="small" @click="pickAlertDestination(alert)" label="Add destination" icon="pi pi-directions" />
							<Button text severity="secondary" icon="pi pi-times" size="small" @click="removeAlert(alert.geofence_id)" />
						</div>
						 <div v-for="destination in alert.destinations" class="flex-row-center gap-2 ml-4">
							<i class="pi pi-directions" />
							{{  useGeofenceStore().geofences[destination.geofence_id].name }}
							<div class="flex-grow-1" />
						 	<Button v-if="alert.destinations" outlined severity="secondary" size="small" @click="enterEditDestination(alert, destination)">
								<Icon source_id="conversion_path" />
								{{ destination.routes.length ? 'Adjust routes' : 'Add route' }}
							</Button>
						</div>
					</template>
				</div>
				<div v-if="deviceAlerts.length === 0">
					No location alerts for this device
				</div>
				<Button label="Add alert" icon="pi pi-plus" size="small" severity="secondary" @click="startAddAlert" />
			</div>

			<div class="flex-col-center">
				<CollapseList :items="[ { label: 'Delete connection', onClick: deleteConnection, severity: 'danger', icon: 'pi pi-trash' } ]" :max="0">
					<template #default="{ item }">
						<Button text v-bind="item" />
					</template>
					<template #button="{ expand }">
						<Button text severity="secondary" :label="expand ? 'Hide' : 'More actions'" />
					</template>
				</CollapseList>
			</div>
		</div>
	</div>

	<DrawerModal ref="addAlertDrawer">
		<p>Get notified when this device enters or exits an area:</p>
		<div class="flex-column mt-2">
			<Button v-for="fence in Array.from(Object.values(useGeofenceStore().geofences)).filter(fence => !deviceAlerts.some(a => a.geofence_id === fence.geofence_id))" text severity="secondary" class="flex-row-center justify-content-between" @click="doAddAlert(fence)">
				{{  fence.name }}
				<!-- <Button text severity="secondary" icon="pi pi-pencil" @click="editFence" /> -->
			</Button>
		</div>
		<Button label="Add geofence" icon="pi pi-plus" size="small" severity="secondary" @click="newFence" />
	</DrawerModal>

	<DrawerModal ref="pickDestinationDrawer">
		<p>Set a destination when leaving </p>
		<div class="flex-column mt-2">
			<Button v-for="fence in Array.from(Object.values(useGeofenceStore().geofences)).filter(fence => fence.geofence_id !== editingAlert?.geofence_id)" text severity="secondary" class="flex-row-center justify-content-between" @click="setAlertDestination(fence)">
				{{  fence.name }}
				<!-- <Button text severity="secondary" icon="pi pi-pencil" @click="editFence" /> -->
			</Button>
		</div>
		<Button label="Add geofence" icon="pi pi-plus" size="small" severity="secondary" @click="newFence" />
	</DrawerModal>

	<div class="card-wrapper" :class="{isIn: draftDestination}">
		<div class="flex-row-center">
			<template v-if="editingWaypoint">
				<Button text rounded severity="secondary" @click="removeWaypoint" :loading="loadingDrivingRoute" :disabled="loadingDrivingRoute">
					<template #icon><Icon source_id="cell_merge" /></template>
				</Button>
			</template>
			<template v-else-if="editingSegment">
				<Button text rounded severity="secondary" @click="splitSegment">
					<template #icon><Icon source_id="commit" /></template>
				</Button>
				<Button v-if="editingSegment.useStraightToNext" text rounded severity="secondary" @click="setSegmentDrivingPath" :loading="loadingDrivingRoute" :disabled="loadingDrivingRoute">
					<template #icon><Icon source_id="conversion_path" /></template>
				</Button>
				<Button v-else text rounded severity="secondary" @click="removeSegmentDrivingPath">
					<template #icon><Icon source_id="conversion_path_off" /></template>
				</Button>
			</template>
			<template v-else>
				Select a segment of the route to edit
			</template>
			<div class="flex-grow-1"/>
			<Button text rounded icon="pi pi-times" severity="secondary" @click="endDestinationEdit" />
			<Button text rounded icon="pi pi-check" severity="info" @click="saveDestinationEdit" />
		</div>
	</div>
</template>

<style scoped lang="scss">

.card-wrapper {
	position: absolute;
	bottom: calc(1rem + var(--safe-area-inset-bottom));
	left: 1rem;
	right: 1rem;
    padding: 0.75rem;
    z-index: 1000;
	filter: drop-shadow(0 0.25rem 0.3rem #0005);
	translate: 0;
	border-radius: 1rem;
	background: #fff;

	translate: 0 calc(100% + 2rem + var(--safe-area-inset-bottom));
	transition: 300ms;

	&.isIn {
		translate: 0 0;
	}

	.collapse-body {
		max-height: 0;
		overflow: hidden;
		transition: 300ms;
	}

	&.expanded {
		bottom: 0;
		left: 0;
		right: 0;
		border-bottom-left-radius: 0;
		border-bottom-right-radius: 0;
		filter: drop-shadow(0 0rem 0.3rem #0005);
	
		.collapse-body {
			margin-top: 1em;
			max-height: calc(100dvh - 10rem - var(--safe-area-inset-top));
			overflow-y: auto;
			padding-bottom: var(--safe-area-inset-bottom);
		}
	}

	.main {
		background-color: #fff;
		border-radius: 50rem;
	}
}
</style>

<style>
:root {
	--selected-segment-width: 5px;
}

.route-segment {
	stroke-width: var(--selected-segment-width);

	&.selected {
		stroke-dasharray: 2px 8px;
		animation: rotate-dash 2s linear infinite;
	}
}


.route-waypoint {
	stroke-width: var(--selected-segment-width);

	&.selected {
		stroke-dasharray: 2px 8px;
		animation: rotate-dash 2s linear infinite;
	}
}

@keyframes rotate-dash {
    0%   { stroke-dashoffset: 0px; }
    100% { stroke-dashoffset: 20px; }
}
</style>