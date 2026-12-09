#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

VERSION_FILE="$ROOT_DIR/version.json"

# ── Version bumping ──────────────────────────────────────────────────

VERSION_BUMP="patch"   # default bump type
NO_BUMP=false
FORCE=false
LOCAL_ONLY=false

for arg in "$@"; do
	case "$arg" in
		--major|--minor|--patch)
			VERSION_BUMP="$arg"
			;;
		--no-bump)
			NO_BUMP=true
			;;
		--force)
			FORCE=true
			;;
		--local-only)
			LOCAL_ONLY=true
			;;
		*)
			echo "Unknown flag: $arg" >&2
			echo "Usage: $0 [--major|--minor|--patch|--no-bump|--force] [-v]" >&2
			exit 1
			;;
	esac
done

# Refuse to deploy from a dirty working tree unless --force is provided.
# Include untracked files so they cannot be accidentally omitted.
if [[ "$FORCE" != true ]] && [[ -n "$(git status --porcelain --untracked-files=all)" ]]; then
	echo "Error: Working tree has uncommitted changes. Commit or stash them before deploying, or use --force to bypass." >&2
	git status --short >&2
	exit 1
fi

if [[ "$NO_BUMP" == false ]]; then
	# Strip leading dashes so jq compares against plain names (major/minor/patch)
	VERSION_BUMP="${VERSION_BUMP#--}"

	# Bump the version in version.json
	BUMPED=$(jq --arg bump "$VERSION_BUMP" '
		def bump:
			split(".") | map(tonumber) |
			if $bump == "major" then
				[(.[0] + 1), 0, 0]
			elif $bump == "minor" then
				[.[0], (.[1] + 1), 0]
			else  # patch
				[.[0], .[1], (.[2] + 1)]
			end |
			map(tostring) |
			join(".");
		.androidLatest = (.androidLatest | bump) |
		.bundleLatest  = (.bundleLatest  | bump)
	' "$VERSION_FILE")

	echo "Bumping version: $VERSION_BUMP → $(echo "$BUMPED" | jq -r '.androidLatest')"
	echo "$BUMPED" > "$VERSION_FILE"
else
	echo "Skipping version bump (--no-bump)."
fi

# Read version variables (from file)
ANDROID_VERSION="$(jq -r '.androidLatest' "$VERSION_FILE")"
BUNDLE_VERSION="$(jq -r '.bundleLatest' "$VERSION_FILE")"

if [[ -z "$ANDROID_VERSION" || "$ANDROID_VERSION" == "null" ]]; then
	echo "Error: Could not read androidLatest from version.json" >&2
	exit 1
fi

# ── SSH / Docker config ──────────────────────────────────────────────

if [[ -f .env.deploy ]]; then
	set -a
	source .env.deploy
	set +a
fi

: "${SSH_USER:?Set SSH_USER in .env.deploy}"
: "${SSH_HOST:?Set SSH_HOST in .env.deploy}"

VERBOSE="${VERBOSE:-}"
OUT=/dev/null
if [[ "$VERBOSE" == "-v" ]]; then
	OUT=/dev/stdout
fi

SSH_TARGET="${SSH_USER}@${SSH_HOST}"
REMOTE_HOME="$(ssh "$SSH_TARGET" 'printf "%s" "$HOME"')"
if [[ -z "$REMOTE_HOME" || "$REMOTE_HOME" != /* ]]; then
	echo "Error: Could not determine an absolute home directory for $SSH_TARGET" >&2
	exit 1
fi
REMOTE_DOWNLOAD_DIR="$REMOTE_HOME/beacon-downloads"
export ANDROID_DOWNLOADS_DIR="$REMOTE_DOWNLOAD_DIR"

# ── Android build ────────────────────────────────────────────────────

# Make sure we won't be overwriting the same version on the server
REMOTE_APK="$REMOTE_DOWNLOAD_DIR/${ANDROID_VERSION}__android.apk"

# Check for existing APK to prevent overwriting
if [[ "$FORCE" != true ]] && ssh "$SSH_TARGET" "test -f '$REMOTE_APK'"; then
	echo "Error: ${ANDROID_VERSION}__android.apk already exists on the server." >&2
	echo "Use --force to overwrite, or bump the version in version.json." >&2
	exit 1
fi

echo "Building Android app (v${ANDROID_VERSION}, bundle v${BUNDLE_VERSION})..."
"$ROOT_DIR/build-android-prod.sh"

APK_PATH="$ROOT_DIR/android/app/build/outputs/apk/production/release/app-production-release-unsigned.apk"
if [[ ! -s "$APK_PATH" ]]; then
	echo "Error: Android APK is missing or empty at $APK_PATH" >&2
	exit 1
fi

# ── Generate signing key if missing (production keystore) ─────────────

SKIP_SIGNING="${SKIP_SIGNING:-false}"
SIGNING_KEYSTORE="${ANDROID_KEYSTORE:-$ROOT_DIR/android/keystore.jks}"
SIGNING_ALIAS="${ANDROID_KEY_ALIAS:-release}"
SIGNING_PASSWORD="${ANDROID_KEY_PASSWORD:-release}"

if [[ "$SKIP_SIGNING" != "true" ]]; then
	if [[ ! -f "$SIGNING_KEYSTORE" ]]; then
		echo "Keystore not found at $SIGNING_KEYSTORE — generating a production signing key…"
		keytool -genkeypair -v \
			-dname "CN=beacon, OU=Engineering, O=Beacon, L=, ST=, C=US" \
			-alias "$SIGNING_ALIAS" \
			-keyalg RSA -keysize 2048 -validity 10000 \
			-keystore "$SIGNING_KEYSTORE" \
			-storepass "$SIGNING_PASSWORD" \
			-keypass "$SIGNING_PASSWORD"
		echo "Keystore generated at $SIGNING_KEYSTORE"
		echo "⚠️  Keep this keystore and password safe — losing them means you can't update your app on the store."
	fi

	if [[ ! -f "$SIGNING_KEYSTORE" ]]; then
		echo "Warning: Keystore not found at $SIGNING_KEYSTORE, skipping signing."
	else
		echo "Signing APK with production keystore..."
		BUILD_TOOLS="$ANDROID_HOME/build-tools"
		APKSIGNER="$BUILD_TOOLS/${ANDROID_BUILD_TOOLS:-$(ls -1 "$BUILD_TOOLS" | sort -V | tail -1)}/apksigner"
		if [[ ! -x "$APKSIGNER" ]]; then
			echo "Error: apksigner not found at $APKSIGNER" >&2
			exit 1
		fi
		"$APKSIGNER" sign \
			--ks "$SIGNING_KEYSTORE" \
			--ks-key-alias "$SIGNING_ALIAS" \
			--ks-pass "pass:$SIGNING_PASSWORD" \
			--key-pass "pass:$SIGNING_PASSWORD" \
			"$APK_PATH"
		echo "APK signed successfully."
	fi
else
	echo "⚠️ Skipping signing!!!"
fi

# ── Capgo bundle build, encrypt ──────────────────────────────

# Make url available to capacitor.config.ts
export VITE_API_BASE_URL="$BEACON_API_BASE_URL"

BUNDLE_DIR="$ROOT_DIR/.capgo_bundle"
mkdir -p "$BUNDLE_DIR"

# Keep a local copy for the development server's BUNDLES_PATH endpoint.
cp "$APK_PATH" "$BUNDLE_DIR/android-latest.apk"
echo "Copied APK to $BUNDLE_DIR/android-latest.apk for the local update endpoint."

echo "Building web assets for Capgo bundle..."
npm run build-only

echo "Creating Capgo bundle zip (v${BUNDLE_VERSION})..."
BUNDLE_ZIP="$BUNDLE_DIR/com.simplyoliveapps.beacon_${BUNDLE_VERSION}.zip"
ENCRYPTED_ZIP="${BUNDLE_ZIP}_encrypted.zip"

BUNDLE_OUTPUT="$(npx -y @capgo/cli@latest bundle zip com.simplyoliveapps.beacon \
  --path "$ROOT_DIR/dist" \
  --bundle "$BUNDLE_VERSION" \
  --name "com.simplyoliveapps.beacon_${BUNDLE_VERSION}.zip" \
  --key-v2 \
  --json 2>&1)" || {
	echo "Error: Capgo bundle zip failed." >&2
	exit 1
}
BUNDLE_CHECKSUM="$(echo "$BUNDLE_OUTPUT" | jq -r '.checksum')"
if [[ -z "$BUNDLE_CHECKSUM" || "$BUNDLE_CHECKSUM" == "null" ]]; then
	echo "Error: Could not extract bundle checksum from Capgo output." >&2
	echo "$BUNDLE_OUTPUT" >&2
	exit 1
fi

# Move zip from ROOT_DIR to BUNDLE_DIR (CLI writes to cwd)
mv "$ROOT_DIR/com.simplyoliveapps.beacon_${BUNDLE_VERSION}.zip" "$BUNDLE_ZIP"

echo "Encrypting Capgo bundle..."
ENCRYPT_OUTPUT="$(npx -y @capgo/cli@latest bundle encrypt "$BUNDLE_ZIP" "$BUNDLE_CHECKSUM" --json 2>&1)" || {
	echo "Error: Capgo bundle encrypt failed." >&2
	echo "$ENCRYPT_OUTPUT" >&2
	exit 1
}
ENCRYPTED_CHECKSUM="$(echo "$ENCRYPT_OUTPUT" | jq -r '.checksum')"
SESSION_KEY="$(echo "$ENCRYPT_OUTPUT" | jq -r '.ivSessionKey')"

if [[ -z "$ENCRYPTED_CHECKSUM" || "$ENCRYPTED_CHECKSUM" == "null" || -z "$SESSION_KEY" || "$SESSION_KEY" == "null" ]]; then
	echo "Error: Could not parse encrypted checksum or session key from Capgo encrypt output." >&2
	echo "$ENCRYPT_OUTPUT" >&2
	exit 1
fi

# The encrypt command writes the encrypted zip to the same directory as the input file
ENCRYPTED_ZIP="$BUNDLE_DIR/com.simplyoliveapps.beacon_${BUNDLE_VERSION}.zip_encrypted.zip"

MANIFEST="{\"version\":\"${BUNDLE_VERSION}\",\"checksum\":\"${ENCRYPTED_CHECKSUM}\",\"session_key\":\"${SESSION_KEY}\"}"
echo "$MANIFEST" > "$BUNDLE_DIR/${BUNDLE_VERSION}__manifest.json"

# Copy encrypted file for local testing
cp $ENCRYPTED_ZIP "$BUNDLE_DIR/${BUNDLE_VERSION}__bundle.zip"


if [[ "$LOCAL_ONLY" == true ]]; then
	echo "Finished! Not uploading to server or committing."
	exit 0;
fi


# ── Deploy Docker ──────────────────────────────────────────────

echo "Deploying production services..."
set +e
DOCKER_HOST="ssh://${SSH_TARGET}" docker compose -f docker-compose-prod.yml up -d --build --force-recreate > "$OUT"
DOCKER_EXIT=$?
set -e

if [[ $DOCKER_EXIT -ne 0 ]]; then
	echo "Error: Docker deployment failed (exit code $DOCKER_EXIT)." >&2
	if [[ "$NO_BUMP" == false ]]; then
		echo "Resetting version.json (deploy failed)." >&2
		git checkout -- "$VERSION_FILE"
	fi
	echo "Aborting deployment." >&2
	exit 1
fi

echo "Cleaning up docker..."
DOCKER_HOST="ssh://${SSH_TARGET}" docker system prune -f --filter "label=com.docker.compose.project=beacon" > "$OUT"


ssh "$SSH_TARGET" "mkdir -p '$REMOTE_DOWNLOAD_DIR'"

echo "Uploading Capgo bundle (v${BUNDLE_VERSION}) to the production host..."
ssh "$SSH_TARGET" "mkdir -p '$REMOTE_DOWNLOAD_DIR'"
scp "$ENCRYPTED_ZIP" "$SSH_TARGET:$REMOTE_DOWNLOAD_DIR/${BUNDLE_VERSION}__bundle.zip.tmp"
ssh "$SSH_TARGET" "mv '$REMOTE_DOWNLOAD_DIR/${BUNDLE_VERSION}__bundle.zip.tmp' '$REMOTE_DOWNLOAD_DIR/${BUNDLE_VERSION}__bundle.zip'"
scp "$BUNDLE_DIR/${BUNDLE_VERSION}__manifest.json" "$SSH_TARGET:$REMOTE_DOWNLOAD_DIR/${BUNDLE_VERSION}__manifest.json.tmp"
ssh "$SSH_TARGET" "mv '$REMOTE_DOWNLOAD_DIR/${BUNDLE_VERSION}__manifest.json.tmp' '$REMOTE_DOWNLOAD_DIR/${BUNDLE_VERSION}__manifest.json'"

# Symlink latest bundle
ssh "$SSH_TARGET" "ln -sf '${BUNDLE_VERSION}__bundle.zip' '$REMOTE_DOWNLOAD_DIR/bundle-latest.zip'"
ssh "$SSH_TARGET" "ln -sf '${BUNDLE_VERSION}__manifest.json' '$REMOTE_DOWNLOAD_DIR/bundle-latest.json'"

echo "Symlinked ${BUNDLE_VERSION}__bundle.zip → bundle-latest.zip"

# ── Push APK and git changes only on success ──────────────────────────

echo "Copying Android APK (v${ANDROID_VERSION}) to the production host..."
scp "$APK_PATH" "$SSH_TARGET:$REMOTE_DOWNLOAD_DIR/${ANDROID_VERSION}__android.apk.tmp"
ssh "$SSH_TARGET" "mv '$REMOTE_DOWNLOAD_DIR/${ANDROID_VERSION}__android.apk.tmp' '$REMOTE_DOWNLOAD_DIR/${ANDROID_VERSION}__android.apk'"

# Symlink latest version for auto-download
ssh "$SSH_TARGET" "ln -sf '${ANDROID_VERSION}__android.apk' '$REMOTE_DOWNLOAD_DIR/android-latest.apk'"

echo "Symlinked ${ANDROID_VERSION}__android.apk → android-latest.apk"

# Push git commit and tag (only on success)
if [[ "$NO_BUMP" == false ]]; then
	echo "Committing and tagging version bump..."
	git add "$VERSION_FILE"
	git commit -m "bump version to v${ANDROID_VERSION}"
	git tag -a "v${ANDROID_VERSION}" -m "Version ${ANDROID_VERSION}"
	git push
	git push --tags
fi

echo "Finished!"