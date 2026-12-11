#!/bin/bash

# Exit immediately if a command exits with a non-zero status
set -e


ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

echo "🚀 Starting Android Deployment..."

# Set the API base URL for the Android build
# Override BEACON_API_BASE_URL before running this script to point at a different server
# If not set, auto-detect the local WiFi IP (en0 on macOS)
if [ -z "$BEACON_API_BASE_URL" ]; then
    LOCAL_IP=$(ipconfig getifaddr en0 2>/dev/null)
    if [ -z "$LOCAL_IP" ]; then
        echo "❌ Error: Could not detect local WiFi IP (en0). Set BEACON_API_BASE_URL manually." >&2
        exit 1
    fi
	export BEACON_API_BASE_URL="http://${LOCAL_IP}:5001/api"
fi
echo "🌐 API Base URL: $BEACON_API_BASE_URL"

# Vite only recognizes env vars prefixed with VITE_
export VITE_API_BASE_URL="$BEACON_API_BASE_URL"

# 1. Build the Vue web app
echo "📦 Building Vue application..."
yarn build-only

# 2. Copy the web build to the Capacitor android folder
echo "📁 Copying web assets to Android..."
npx cap copy android

# 3. Sync plugins and native dependencies
echo "🔄 Syncing Capacitor plugins..."
npx cap sync android

# 4. Build the APK using Gradle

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

# We use 'cd android' to run the gradle wrapper directly
echo "🛠️  Building localDev APK via Gradle..."
cd android
./gradlew assembleLocalDevDebug "-PBEACON_API_BASE_URL=$BEACON_API_BASE_URL" "-PANDROID_VERSION=$ANDROID_VERSION" "-PBUNDLE_VERSION=$BUNDLE_VERSION"
cd ..

# 5. Install the generated APK via ADB
echo "📲 Installing localDev APK to device via ADB..."
# The default path for the localDev debug APK
APK_PATH="android/app/build/outputs/apk/localDev/debug/app-localDev-debug.apk"

if [ -f "$APK_PATH" ]; then
    adb -s emulator-5554 install -r "$APK_PATH"
    echo "✅ Deployment Successful!"
else
    echo "❌ Error: APK not found at $APK_PATH"
    exit 1
fi
