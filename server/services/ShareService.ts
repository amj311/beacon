import { prisma } from "../../prisma/client";
import { time } from "@core/utils/timeUtils";
import type { LocationShare as LocationShareDb } from "@prisma/client";
import { normalizeToArray } from "@core/utils/miscUtils";
import { ACTIVE_REQUEST_THRESHOLD_MS, type EncryptedLocationPayload, type LocationShareApi, type ShareLink, type ShareRequest } from "@core/models/LocationShare";

export const ShareService = {
	async getSharedWithDevice(device_id: string, locationSince?: string) {
		const shares = await prisma.locationShare.findMany({
			where: {
				to_device_id: device_id,
				revoked_at: null,
			},
			include: {
				locationUpdates: locationSince ? {
					where: {
						timestamp: {
							gte: new Date(locationSince)
						},
					},
					orderBy: {
						timestamp: 'asc',
					}
				} : true,
			}
		})
		return dbShareToStandardMany(shares);
	},
	async getSharedFromDevice(device_id: string) {
		const shares = await prisma.locationShare.findMany({
			where: {
				from_device_id: device_id,
				revoked_at: null,
			}
		})
		return dbShareToStandardMany(shares);
	},

	async confirmDeviceByExchangeKey(device_id: string, exchange_public_key: string) {
 		return await prisma.device.findFirst({
            where: { exchange_public_key, device_id },
        });
	},

	async initShareRequest(request: ShareRequest) {
		// abort if active share already exists
		const approved = await prisma.locationShare.findMany({
			where: {
				to_device_id: request.to_device_id,
				from_device_id: request.from_device_id,
				revoked_at: null,
			}
		});
		if (approved.length > 0) {
			throw new Error("Share already exists");
		}

		// just deleted other pending for both devices
		// only allow one open request at a time
		await prisma.shareRequest.deleteMany({
			where: {
				OR: [
					{ to_device_id: request.to_device_id },
					{ from_device_id: request.from_device_id },
				]
			}
		});

		return await prisma.shareRequest.create({
			data: request
		})
	},

	async getActiveShareRequest(from_device_id: string): Promise<ShareRequest | null> {
		const request = await prisma.shareRequest.findFirst({
			where: {
				from_device_id,
				requested_at: {
					gt: new Date(Date.now() - ACTIVE_REQUEST_THRESHOLD_MS),
				},
			},
		});

		return !request ? null : {
			...request,
			requested_at: request.requested_at.toISOString(),
		} as unknown as ShareRequest;
	},

	async approveShareRequest(from_device_id: string, to_device_id: string, location: EncryptedLocationPayload | null) {
		const request = await prisma.shareRequest.findFirst({
			where: {
				from_device_id,
				to_device_id,
				requested_at: {
					gt: new Date(Date.now() - ACTIVE_REQUEST_THRESHOLD_MS),
				},
			},
		});
		if (!request) {
			throw new Error('bad request');
		}

		// if reciprocated, create other direction as well
		const shareFromRequester = request.reciprocate ? dbShareToStandard(await prisma.locationShare.upsert({
			where: {
				from_device_id_to_device_id: {
					from_device_id: to_device_id,
					to_device_id: from_device_id,
				}
			},
			create: {
				from_device_id: to_device_id,
				to_device_id: from_device_id,
				shared_at: new Date(),
			},
			update: {
				shared_at: new Date(),
				revoked_at: null,
			}
		}))! : null;

		const shareFromApprover = dbShareToStandard(await prisma.locationShare.upsert({
			where: {
				from_device_id_to_device_id: {
					from_device_id,
					to_device_id,
				}
			},
			create: {
				from_device_id,
				to_device_id,
				shared_at: new Date(),
			},
			update: {
				shared_at: new Date(),
				revoked_at: null,
			}
		}))!;

		if (location) {
			await this.updateLocation(from_device_id, to_device_id, location);
		}

		return {
			shareFromRequester,
			shareFromApprover,
		}
	},

	async getApprovedShare(to_device_id: string, from_device_id: string) {
		const shareFromApprover = dbShareToStandard(await prisma.locationShare.findFirst({
			where: {
				to_device_id,
				from_device_id,
				revoked_at: null,
			},
			include: {
				locationUpdates: {
					orderBy: {
						timestamp: 'asc',
					}
				},
			}
		}));

		if (!shareFromApprover) {
			return null;
		}

		const shareFromRequester = dbShareToStandard(await prisma.locationShare.findFirst({
			where: {
				to_device_id: from_device_id,
				from_device_id: to_device_id,
				revoked_at: null,
			}
		}));

		return {
			shareFromApprover,
			shareFromRequester,
		};
	},

	async updateLocation(from_device_id: string, to_device_id: string, payload: EncryptedLocationPayload) {
		const share = await prisma.locationShare.findFirst({
			where: {
				to_device_id,
				from_device_id,
				revoked_at: null,
			}
		});

		if (!share) {
			throw new Error("No share between devices!");
		}

		await prisma.locationUpdate.create({
			data: {
				location_share_id: share.location_share_id,
				location: JSON.stringify(payload),
				timestamp: new Date(),
			}
		})

		// only store a limited batch, enough for a sleeping device to catch up when it syncs
		// doesn't guarantee all devices get all history, just a recent batch when they are active
		const maxHistory = 20;
		const oldest = await prisma.locationUpdate.findFirst({
			where: {
				location_share_id: share.location_share_id,
			},
			orderBy: { timestamp: 'desc' },
			skip: maxHistory,
		})
		if (oldest) {
			await prisma.locationUpdate.deleteMany({
				where: {
					location_share_id: share.location_share_id,
					timestamp: {
						gte: oldest.timestamp,
					}
				}
			})
		}
	},

	async revokeShare(from_device_id: string, to_device_id: string, acting_device_id: string) {
		// Revoke the share from from_device_id -> to_device_id
		await prisma.locationShare.updateMany({
			where: {
				from_device_id,
				to_device_id,
				revoked_at: null,
			},
			data: {
				revoked_at: new Date(),
				revoked_by_device_id: acting_device_id,
			}
		});
	},

	// Helper to convert seconds from DB to milliseconds for internal use
	secondsToMs(seconds: number): number {
		return seconds * 1000;
	},

	// Helper to check if the link is expired
	isLinkExpired(link: any): boolean {
		const expiresAt = link.expires_at_seconds;
		// Check if the expiry time stored in seconds is less than current time in seconds
		return expiresAt < Math.floor(Date.now() / 1000);
	},

	/**
	 * Retrieves the active share link for a given device.
	 * Self-cleans expired links.
	 */
	async getShareLink(from_device_id: string): Promise<ShareLink | null> {
		const link = await prisma.shareLink.findUnique({
			where: {
				from_device_id,
			},
		});

		if (!link) {
			return null;
		}

		if (this.isLinkExpired(link)) {
			await prisma.shareLink.delete({
				where: {
					from_device_id,
				}
			});
			return null;
		}

		return {
			from_device_id: link.from_device_id,
			code: link.code,
			expires_at_ms: this.secondsToMs(link.expires_at_seconds), // Convert seconds to ms for TS type
			payload: link.payload,
		};
	},

	/**
	 * Upserts (creates or updates) the share link for a device, effectively regenerating the link.
	 * @param linkData Contains the code, expiry time, and payload for the new link.
	 */
	async upsertShareLink({ from_device_id, code, expires_at_ms, payload }: { from_device_id: string, code: string, expires_at_ms: number, payload: string }): Promise<ShareLink> {
		const seconds = Math.floor(expires_at_ms / 1000);
		
		// Upsert over existing device id - only one each
		const link = await prisma.shareLink.upsert({
			where: {
				from_device_id: from_device_id,
			},
			create: {
				from_device_id: from_device_id,
				code: code,
				expires_at_seconds: seconds,
				payload: payload,
			},
			update: {
				code: code,
				expires_at_seconds: seconds,
				payload: payload,
			}
		});

		return {
			from_device_id: link.from_device_id,
			code: link.code,
			expires_at_ms: this.secondsToMs(link.expires_at_seconds),
			payload: link.payload,
		};
	},

	/**
	 * Retrieves the share link by its public code.
	 * Self-cleans expired links.
	 */
	async getShareLinkByCode(code: string): Promise<ShareLink | null> {
		const link = await prisma.shareLink.findUnique({
			where: {
				code,
			},
		});

		if (!link) {
			return null;
		}

		if (this.isLinkExpired(link)) {
			await prisma.shareLink.delete({
				where: {
					code,
				}
			});
			return null;
		}
		
		return {
			from_device_id: link.from_device_id,
			code: link.code,
			expires_at_ms: this.secondsToMs(link.expires_at_seconds),
			payload: link.payload,
		};
	},
};

function dbShareToStandardMany(shares: Array<NonNullable<LocationShareDb>>): Array<LocationShareApi> {
	const batch = normalizeToArray(shares);
	return batch.map(share => dbShareToStandard(share)!);
}

function dbShareToStandard(share: LocationShareDb | null): LocationShareApi | null {
	if (!share) {
		return null;
	}
	return {
		location_share_id: share.location_share_id,
		from_device_id: share.from_device_id,
		to_device_id: share.to_device_id,
		locationUpdates: (share as any).locationUpdates,
	}
}