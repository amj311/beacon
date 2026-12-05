#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

ENV_FILE="$ROOT_DIR/.env.deploy"
if [[ ! -f "$ENV_FILE" ]]; then
    echo "Error: $ENV_FILE was not found." >&2
    exit 1
fi

# Load deployment settings from the same file used by deploy.sh.
set -a
source "$ENV_FILE"
set +a

if [[ -z "${BEACON_API_BASE_URL:-}" ]]; then
    echo "Error: Set BEACON_API_BASE_URL in .env.deploy (for example, https://api.example.com/api)." >&2
    exit 1
fi

export VITE_API_BASE_URL="$BEACON_API_BASE_URL"

ANDROID_VERSION="$(jq -r '.androidLatest' "$ROOT_DIR/version.json")"
if [[ -z "$ANDROID_VERSION" || "$ANDROID_VERSION" == "null" ]]; then
    echo "Error: Could not read androidLatest from version.json" >&2
    exit 1
fi
export ANDROID_VERSION

BUNDLE_VERSION="$(jq -r '.bundleLatest' "$ROOT_DIR/version.json")"
if [[ -z "$BUNDLE_VERSION" || "$BUNDLE_VERSION" == "null" ]]; then
    echo "Error: Could not read bundleLatest from version.json" >&2
    exit 1
fi
export BUNDLE_VERSION

echo "Building web assets with API URL: $BEACON_API_BASE_URL"
yarn build-only

echo "Syncing web assets and plugins to Android..."
npx cap sync android

echo "Building Android release APK (v${ANDROID_VERSION}, bundle v${BUNDLE_VERSION})..."
(
    cd android
    ./gradlew assembleProductionRelease "-PBEACON_API_BASE_URL=$BEACON_API_BASE_URL" "-PANDROID_VERSION=$ANDROID_VERSION" "-PBUNDLE_VERSION=$BUNDLE_VERSION"
)

echo "Android APK built: $ROOT_DIR/android/app/build/outputs/apk/production/release/app-production-release-unsigned.apk"
