/**
 * Serves the Android Asset Links file for Universal Links verification.
 * Android fetches this at install time to prove the app owns the domain.
 *
 * GET /.well-known/assetlinks.json
 */

export default (fastify, _, done) => {
	const packageName = 'com.simplyoliveapps.beacon';
	const sha256Fingerprint = process.env.ANDROID_SHA256 || '';

	fastify.get('/.well-known/assetlinks.json', async (_, reply) => {
		const assetlinks = [
			{
				relation: ['delegate_permission/common.handle_all_urls'],
				target: {
					namespace: 'android_app',
					package_name: packageName,
					sha256_cert_fingerprints: [sha256Fingerprint],
				},
			},
		];

		return reply
			.header('Content-Type', 'application/json')
			.send(assetlinks);
	});

	done();
};
