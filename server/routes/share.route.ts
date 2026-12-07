import type { ShareRequest } from "@core/models/LocationShare";
import { ShareService } from "server/services/ShareService";

export default (fastify, _, done) => {

	// Get all locations shared to a device
    fastify.get('/for/:acting_device_id/:location_since', async (request, reply) => {
        const { acting_device_id, location_since } = request.params;

        if (!acting_device_id) {
            return reply.status(400).send({ success: false, message: 'device_id required' });
        }

        try {
            const sharedToDevice = await ShareService.getSharedWithDevice(acting_device_id, location_since);
            const sharedFromDevice = await ShareService.getSharedFromDevice(acting_device_id);
            return { success: true, data: { sharedToDevice, sharedFromDevice } };
        } catch (err) {
            console.error('Error getting shared with device:', err);
            return reply.status(500).send({ success: false });
        }
    });

	fastify.get('/exists', async (request, reply) => {
        const { device_id, exchange_public_key } = request.query;

        if (!device_id || !exchange_public_key) {
            return reply.status(400).send({ success: false, error_code: 'bad request' });
        }

        try {
            const device = await ShareService.confirmDeviceByExchangeKey(device_id, exchange_public_key);
            return { success: true, data: Boolean(device) };
        } catch (err) {
            console.error('Error registering device:', err);
            return reply.status(500).send({ success: false, message: 'Failed to register device' });
        }
    });

	/**
	 * A receiving device requests to have the location from a sharing device.
	 * The sharing device has presented itself by some means (QR, NFC) and is polling for the
	 * receiving device tgo make this request.
	 */
	fastify.post('/init-request', async (request, reply) => {
		try {
			const {
				from_device_id,
				from_exchange_key,
				acting_device_id,
				share_payload,
				requested_at,
				reciprocate,
			 } = request.body;
			// verify other device exists
			const fromDevice = await ShareService.confirmDeviceByExchangeKey(from_device_id, from_exchange_key);
			if (!fromDevice) { 
				return reply.status(400).send({ success: false, message: 'bad request' });
			}

			const data = await ShareService.initShareRequest({
				from_device_id,
				to_device_id: acting_device_id,
				requested_at,
				reciprocate,
				share_payload,
			});
			return { success: true, data };
		}
		catch (e) {
			console.error(e);
			return reply.status(500).send({ success: false });
		}
	});

	/**
	 * The sharing device polls for new requests while it is in sharing mode.
	 * Requests are extremely short lived so this interaction must be instantaneous, and only for one device at a time.
	 */
	fastify.get('/poll-request/:acting_device_id', async (request, reply) => {
		try {
			const { acting_device_id } = request.params;
			const data = await ShareService.getActiveShareRequest(acting_device_id);
			return { success: true, data };
		}
		catch (e) {
			console.error(e);
			return reply.status(500).send({ success: false });
		}
	});

	/**
	 * The sharing device polls for new requests while it is in sharing mode.
	 * Requests are extremely short lived so this interaction must be instantaneous, and only for one device at a time.
	 */
	fastify.post('/approve-request/:acting_device_id/:to_device_id', async (request, reply) => {
		const location = request.body;
		try {
			const { acting_device_id: from_device_id, to_device_id } = request.params;
			const data = await ShareService.approveShareRequest(from_device_id, to_device_id, location);
			return { success: true, data };
		}
		catch (e) {
			console.error(e);
			return reply.status(500).send({ success: false });
		}
	});

	/**
	 * The receiving device polls for approval on its request
	 */
	fastify.get('/poll-approval/:acting_device_id/:from_device_id', async (request, reply) => {
		try {
			const { acting_device_id, from_device_id } = request.params;
			const data = await ShareService.getApprovedShare(acting_device_id, from_device_id);
			return { success: true, data };
		}
		catch (e) {
			console.error(e);
			return reply.status(500).send({ success: false });
		}
	});

	/**
	 * Post location
	 */
	fastify.post('/location', async (request, reply) => {
		try {
			const { acting_device_id, to_device_id, location } = request.body;

			await ShareService.updateLocation(acting_device_id, to_device_id, location);
			return { success: true };
		}
		catch (e) {
			console.error(e);
			return reply.status(500).send({ success: false });
		}
	});

	/**
	 * GET /link/me
	 * Retrieves the active share link for the authenticated device.
	 * Returns null if no link exists or if the link has expired.
	 */
	fastify.get('/link/me', async (request, reply) => {
		try {
			const acting_device_id = request.device?.device_id;

			if (!acting_device_id) {
				return reply.status(400).send({ success: false, message: 'acting_device_id required' });
			}

			const link = await ShareService.getShareLink(acting_device_id);
			return { success: true, data: link };
		}
		catch (e) {
			console.error(e);
			return reply.status(500).send({ success: false, message: 'Failed to retrieve share link' });
		}
	});

	/**
	 * POST /link/me
	 * Creates or regenerates a share link for the authenticated device.
	 * Expects: { code, expires_at_ms, payload }
	 */
	fastify.post('/link/me', async (request, reply) => {
		try {
			const acting_device_id = request.device?.device_id;
			const { code, expires_at_ms, payload } = request.body;

			if (!acting_device_id || !code || !expires_at_ms || !payload) {
				return reply.status(400).send({ success: false, message: 'code, expires_at_ms, and payload are required' });
			}

			const link = await ShareService.upsertShareLink({
				from_device_id: acting_device_id,
				code,
				expires_at_ms,
				payload,
			});
			return { success: true, data: link };
		}
		catch (e) {
			console.error(e);
			return reply.status(500).send({ success: false, message: 'Failed to create share link' });
		}
	});

	/**
	 * GET /link/lookup/:code
	 * Retrieves a share link by its public code.
	 * Returns null if the link doesn't exist or has expired.
	 */
	fastify.get('/link/lookup/:code', async (request, reply) => {
		try {
			const { code } = request.params;

			if (!code) {
				return reply.status(400).send({ success: false, message: 'code required' });
			}

			const link = await ShareService.getShareLinkByCode(code);
			return { success: true, data: link };
		}
		catch (e) {
			console.error(e);
			return reply.status(500).send({ success: false, message: 'Failed to lookup share link' });
		}
	});

    /**
     * DELETE /revoke
     * Revokes both directions of a share between two devices.
     * The acting device is marked as the revoker.
     */
    fastify.delete('/revoke-both', async (request, reply) => {
        try {
            const { from_device_id, to_device_id, acting_device_id } = request.body as {
                from_device_id: string;
                to_device_id: string;
                acting_device_id: string;
            };

            if (!from_device_id || !to_device_id || !acting_device_id) {
                return reply.status(400).send({ success: false, message: 'from_device_id, to_device_id, and acting_device_id are required' });
            }

            await ShareService.revokeShare(from_device_id, to_device_id, acting_device_id);
            await ShareService.revokeShare(to_device_id, from_device_id, acting_device_id);
            return { success: true };
        }
        catch (e) {
            console.error(e);
            return reply.status(500).send({ success: false, message: 'Failed to revoke share' });
        }
    });

    done();
};