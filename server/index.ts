import 'dotenv/config';

import Fastify from "fastify";
interface RequestWithSessionUser {
	sessionUser: any;
}
import path from "path";
import { createReadStream, existsSync, readdirSync, readFileSync } from "fs";
import sessionAuthMiddleware from "./services/SessionService";
import version from '../version.json';

const app = Fastify({
	logger: false,
	// https: httpsOptions
	trustProxy: true,
});
app.register(require('@fastify/cors'), {
	origin: true,
	methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization']
});

// health check
app.get('/api', (request, reply) => {
	return ":)";
})

function parseSemVer(semVer: string) {
	const [major, minor, patch] = semVer.split('.').map(Number);
	return { major, minor, patch };
}

function semVerDiff(lower: string, higher: string) {
	const parsed1 = parseSemVer(lower);
	const parsed2 = parseSemVer(higher);
	if (parsed1.major < parsed2.major) {
		return 'major';
	}
	if (parsed1.minor < parsed2.minor) {
		return 'minor';
	}
	if (parsed1.patch < parsed2.patch) {
		return 'patch';
	}
	return 'sameOrGreater';
}

// Let apps know when OTA update is available
app.post('/api/updates/check', async (request, reply) => {
	const { version_name: deviceBundleVersion, version_build: nativeVersion } = request.body as any;

	if (semVerDiff(nativeVersion, version.androidLatest) === 'major') {
		return {
			updateApk: true,
			urgent: true,
		}
	}

	// Minor version diff indicates optional apk upgrade
	if (semVerDiff(nativeVersion, version.androidLatest) === 'minor') {
		return {
			updateApk: true,
		}
	}

	// Minor version diff indicates optional apk upgrade
	if (semVerDiff(nativeVersion, version.androidLatest) === 'patch') {
		return {
			updateApk: true,
		}
	}

	return {
		updateApk: false,
	}

	// capacitor never got over https issues. every update is now an apk update.
	// // All other cases just notify most recent version
	// const protocol = (request.headers['x-forwarded-proto'] as string) || 'https';
	// const bundleUrl = protocol + '://' + request.host + `/api/downloads/bundle/${version.bundleLatest}`;

	// const manifestPath = path.join(__dirname, (process.env.BUNDLES_PATH || '../downloads'), `/${version.bundleLatest}__manifest.json`);
	// const { default: versionManifest } = await import(manifestPath);

	// return {
	// 	url: bundleUrl,
	// 	"version": version.bundleLatest,
	// 	"checksum": versionManifest.checksum,
	// 	"session_key": versionManifest.session_key,
	// }
});

// Serve the APK copied to the production host by deploy.sh.
app.get('/api/downloads/android/latest', (request, reply) => {
	const apkPath = path.join(__dirname, (process.env.BUNDLES_PATH || '../downloads'), `/${version.androidLatest}__android.apk`);
	console.log("getting apk", apkPath)
	if (!existsSync(apkPath)) {
		return reply.status(404).send({ message: 'Android app download is not available' });
	}

	return reply
		.type('application/vnd.android.package-archive')
		.header('Content-Disposition', `attachment; filename="beacon-android-${version.androidLatest}.apk"`)
		.send(createReadStream(apkPath));
});

app.get('/api/downloads/bundle/:version', (request, reply) => {
	const { version } = request.params as any;
	console.log("DOWNLOADING BUNDLE!!!", version)
	console.log(path.join(__dirname, process.env.BUNDLES_PATH || ''))
	const bundlePath = path.join(__dirname, (process.env.BUNDLES_PATH || '../downloads'), `/${version}__bundle.zip`);
	if (!existsSync(bundlePath)) {
		return reply.status(404).send({ message: 'Bundle download is not available' });
	}

	return reply
    	.type('application/zip')
		.header('Content-Disposition', `filename="bundle-${version}.zip"`)
		.send(createReadStream(bundlePath));
});

app.addHook('onResponse', (request, reply) => {
	const sign = reply.statusCode >= 200 && reply.statusCode < 300 ? '✅' : '❌';
	console.log(`${sign} ${reply.statusCode} - ${request.method} ${request.url}`);
});

// unauthenticated routes
app.register((api, _, done) => {
    api.register(require('./routes/auth.route'), { prefix: '/auth' });

    done();
}, { prefix: '/api' });

// Android Universal Links verification (served at domain root, not under /api)
app.register(require('./routes/assetlinks.route'), { prefix: '' });

// authenticated routes
app.register((api, _, done) => {
	api.addHook('preValidation', sessionAuthMiddleware);

	api.register(require('./routes/share.route'), { prefix: '/shares' });
	api.register(require('./routes/device.route'), { prefix: '/device' });

	api.setNotFoundHandler((req, reply) => {
		reply.status(404).send({ message: 'Not Found' });
	})


	// admin routes
	app.register((api, _, done) => {
		// First check if user has admin privilege - run after session auth
		api.addHook('preValidation', (request: any, reply, done): void => {
			const user = request.sessionUser;
			if (!user.isAdmin) {
				reply.status(403).send({ message: 'Access denied: Admin privileges required' });
				done();
				return;
			}
			done();
		});

		api.get('/', (request, reply) => {
			return {
				success: true,
				message: 'Admin API',
				data: {}
			}
		});

		done();
	}, { prefix: '/admin' });

	done();
}, { prefix: '/api' });


// Serving the static app in PROD
app.register(require('@fastify/static'), {
	root: path.join(__dirname, '../dist'),
});
app.setNotFoundHandler((req, reply) => {
	const stream = createReadStream(path.join(__dirname, '../dist') + '/index.html'); // for app sub-routing
	reply.type('text/html').send(stream)
})

app.setErrorHandler((error: any, request, reply) => {
	console.error('\nError: ', error)
	if (error.isApiError) {
		throw error;
	}
	reply.status(500).send({
		message: "Internal Server Error"
	});
});

// Run the server!
(async () => {
	try {
		const port = Number(process.env.PORT || 5000);
		const host = `0.0.0.0`; // Listen on all interfaces to allow external connections
		await app.listen({ port, host });
		console.log(`Server started and listening on ${host}:${port}`)
	} catch (err) {
		console.error(err)
		process.exit(1)
	}
})();
