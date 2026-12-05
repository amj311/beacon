Here’s a minimal self-hosted Capgo v2 encrypted-bundle flow. The plugin makes the update-check POST, downloads and verifies the bundle, and applies it; your server just returns metadata for the right release. The response must include the encrypted bundle’s checksum and session_key. 
capgo.app

# 1. Install and configure the plugin

```bash


npm install @capgo/capacitor-updater
npx cap sync

# Create the key pair; keep .capgo_key_v2 private and out of git.
npx @capgo/cli@latest key create

# Add the public key to Capacitor config.
npx @capgo/cli@latest key save --key ./.capgo_key_v2.pub
```
Configure the updater to use your endpoint:

```ts


// capacitor.config.ts
import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.example.app',
  appName: 'Example',
  webDir: 'dist',
  plugins: {
    CapacitorUpdater: {
      updateUrl: 'https://updates.example.com/api/check',
      // key save should configure the publicKey for the app
    },
  },
};

export default config;
```

Then sync and build a new native app, so that binary includes the public key. The plugin requires it to decrypt and verify v2 updates. Never ship the private key in the app or send it to your server. 
GitHub

# 2. Create an encrypted bundle in your release process

Build your web assets first, then create the Capgo-format ZIP and encrypt it:

```bash


npm run build

# Creates a compatible ZIP and reports its version/checksum.
npx @capgo/cli@latest bundle zip com.example.app \
  --path dist --key-v2 --json

# Use the ZIP path and original checksum reported above.
npx @capgo/cli@latest bundle encrypt path/to/bundle.zip ORIGINAL_CHECKSUM
```

The encrypt command returns ivSessionKey and an encrypted checksum. Upload the encrypted ZIP to your HTTPS storage. Store the returned values with the release record: use ivSessionKey as session_key, and use the encrypted checksum—not the original ZIP checksum—in the update response. 
GitHub

# 3. Return the release from your endpoint

Your endpoint receives app/device version information in a POST body. Select a compatible release and return:

```json


{
  "version": "1.2.3",
  "url": "https://updates.example.com/bundles/1.2.3.zip",
  "checksum": "ENCRYPTED_CHECKSUM_FROM_ENCRYPT_COMMAND",
  "session_key": "IV_SESSION_KEY_FROM_ENCRYPT_COMMAND"
}
```

When there’s no update, return a response without a bundle URL, such as:

```json


{
  "message": "No update available",
  "version": ""
}
```