import { time } from "@core/utils/timeUtils";

type StoredLinkParams = {
	shareLinkId: string | null,
	shareLinkPassword: string | null,
	seen_at,
}

const StorageLimit = time(1, 'minute').ms;

const KEY = 'beacon__share_link_params';

/**
 * Reads share link query params from the current route and updates reactive refs.
 * Call this once at app startup and in a router beforeEach guard.
 */
export function storeShareLinkParams(): { shareLinkId: string | null, shareLinkPassword: string | null } {
	const url = new URL(location.href);

	console.log(url, url.search)

	const id = typeof url.searchParams.get('shareLinkId') === 'string' ? url.searchParams.get('shareLinkId') : null;
	const pw = typeof url.searchParams.get('pw') === 'string' ? url.searchParams.get('pw') : null;
	
	localStorage.setItem(KEY, JSON.stringify({
		shareLinkId: id,
		shareLinkPassword: pw,
		seen_at: Date.now(),
	}))
	
	url.searchParams.delete('shareLinkId');
	url.searchParams.delete('pw');
	history.replaceState(history.state, '', url.toString());

	return { shareLinkId: id, shareLinkPassword: pw };
}

export function getStoredParams(): StoredLinkParams | null {
	const stored = JSON.parse(localStorage.getItem(KEY) || 'null') as StoredLinkParams | null;
	if (!stored || stored.seen_at < Date.now() - StorageLimit) {
		return null;
	}
	return stored;
}

export function removeStoredParams() {
	localStorage.removeItem(KEY);
}
