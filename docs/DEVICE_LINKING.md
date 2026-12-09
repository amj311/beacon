# Device Linking

## Overview

Devices in this app link through **two distinct flows** that both achieve the same cryptographic handshake — exchanging X25519 exchange keys and establishing a shared symmetric `groupKey` — but differ in how the devices discover each other:

| Flow | Discovery | Link TTL | Password Required |
|------|-----------|----------|-------------------|
| **QR Code** | Direct camera scan (proximity) | ~1 minute | No — keys wrapped directly with X25519 ECDH |
| **Share Link** | Code + password (remote / asynchronous) | ~1 hour | Yes — password stretches via SHA-256 → HKDF → XChaCha20 |

Both flows end with the same result: two `LocationShare` records (one per direction), a `LinkedDeviceConfig` persisted locally, and the ability to exchange encrypted location updates.

---

## Database Schema

Full schema: [`prisma/schema.prisma`](../prisma/schema.prisma)

### `Device`

Represents a registered device. Each device has two key pairs — **Ed25519** for authentication/signing and **X25519** for ECDH key exchange during linking. Devices can be revoked (soft-delete) by another authorized device.

📄 [`core/models/Device.ts`](../core/models/Device.ts) — TypeScript types

### `LocationShare`

One-way relationship between two devices. The composite PK (`from_device_id`, `to_device_id`) enforces at most one active share per direction. `revoked_at` soft-deletes without removing history.

📄 [`core/models/LocationShare.ts`](../core/models/LocationShare.ts) — TypeScript types

### `ShareRequest`

Ephemeral record created during the QR flow. Holds the encrypted key-wrapped payload. Deleted once a `LocationShare` is created; only one pending request per device at a time.

### `ShareLink`

Stores the password-encrypted share link payload. One link per device, self-cleaning (expired links are deleted on lookup). The `payload` column contains a hex-encoded blob that can only be decrypted with the correct password.

### `LocationUpdate`

Encrypted location snapshot tied to a `LocationShare`. Only the most recent ~20 updates are retained per share — oldest are pruned on insert.

### `LocationRequest`

Audit log of all location request attempts, including invalid ones (nullable `requesting_from_device_id`).

---

## Cryptographic Primitives

| Purpose | Algorithm | Library |
|---------|-----------|---------|
| Device auth keys | **Ed25519** (EdDSA) | `@noble/curves` |
| Key exchange (QR) | **X25519** (ECDH) | `@noble/curves` |
| Recovery phrase → signing key | **BIP-39** mnemonic → **HKDF** → Ed25519 at path `m/44'/1234'/0'/0'` | `@scure/bip39`, `micro-ed25519-hdkey` |
| Symmetric encryption (QR) | **XChaCha20-Poly1305** AEAD | `@noble/ciphers/chacha` |
| Symmetric encryption (link) | **XChaCha20-Poly1305** AEAD | `@noble/ciphers/chacha` |
| Key derivation (link) | **SHA-256 stretching** (10,000 iterations) → **HKDF-SHA256** | `@noble/hashes` |
| Random bytes | Web Crypto `crypto.getRandomValues` | built-in |
| Encoding | Base64url (keys), hex (link blobs), short code alphabet (link codes) | custom |

### QR Flow — Key Wrapping

The receiving device generates an X25519 key pair and sends its public key to the sharing device inside a `ShareRequest.share_payload`. The sharing device then:

1. Runs **X25519 ECDH** with its private key + the receiver's public key to derive a shared secret.
2. Derives a symmetric key from the shared secret (via HKDF).
3. Encrypts the `groupKey` (the actual location-sharing key) with that symmetric key — this is the "key wrap".
4. The receiver unwraps it with its private key to recover the `groupKey`.

### Link Flow — Password-Protected Encryption

1. The **link owner** generates:
   - A random **12-character code** from alphabet `0123456789BCDEFGHJKMNPQRSTVWXYZ` (32 chars), formatted as `XXXX-XXXX-XXXX`.
   - A random **12-character passphrase** (same alphabet).
   - A `ShareInit` payload containing the device ID, exchange public key, expiry, and optional profile.
2. The payload is encrypted with **XChaCha20-Poly1305**, using a key derived from the passphrase via:
   - **SHA-256 stretching** (10,000 iterations) with random 16-byte salt.
   - **HKDF-SHA256** to produce a uniform 32-byte key.
3. The encrypted blob is packed as: `VERSION (1B) | SALT (16B) | NONCE (24B) | CT‖TAG (ct+16B)`, then hex-encoded.
4. The hex blob, code, and expiry are stored in `ShareLink` on the server.
5. The **receiver** enters the code and password, the server fetches the blob, and the receiver decrypts it locally.

### Location Encryption

Once the `groupKey` is established, all location updates are encrypted with:

```typescript
type EncryptedLocationPayload = {
    nonce_64url: string,
    ciphertext_64url: string,
    keyId: string,
}
```

The `groupKey` is used as the XChaCha20 key; a fresh random nonce is generated per location update.

---

## UI Flows

### QR Code Flow

```
┌─────────────────────┐          ┌─────────────────────┐
│   Device A (Approver)│          │ Device B (Requester) │
└─────────┬───────────┘          └─────────┬───────────┘
          │                                 │
          │  Opens ShareInitDrawer         │
          │  (mode: approve)               │
          │                                 │
          │  Displays QR code              │
          │  containing ShareInit payload: │
          │  { fromDeviceId, fromExchangeKey, │
          │    expiresAt, profile }         │
          │                                 │
          │              ┌──────────────────┘
          │              │  Device B scans QR
          │              │  Extracts ShareInit
          │              │
          │              │  Generates X25519 key pair
          │              │  Creates ShareRequest with wrapped key
          │              │
          │  ←── POST /shares/init-request ──│
          │                                 │
          │  Polls for requests             │  Polls for approval
          │  GET /shares/poll-request/:id   │  GET /shares/poll-approval/:id/:fromId
          │                                 │
          │  Finds request, shows pairing   │  Waits for approval
          │  code (6-char verification)     │
          │                                 │
          │  User verifies code matches     │  User verifies code matches
          │                                 │
          │  POST /shares/approve-request  │
          │  :fromId/:toId + encrypted loc  │
          │                                 │
          │  ←──── Returns both shares ────│
          │                                 │
          │  Both devices:                  │  Both devices:
          │  - Save LinkedDeviceConfig     │  - Save LinkedDeviceConfig
          │  - Store groupKey locally      │  - Store groupKey locally
          │  - Begin polling locations     │  - Begin polling locations
          └─────────────────────────────────┴──────────────────────────┘
```

**Key characteristics:**
- Proximity-based (QR scan requires line-of-sight).
- Fast — ~1 minute active window.
- No password required — keys wrapped via X25519 ECDH.
- `ShareRequest` is ephemeral and deleted after use.

### Share Link Flow

```
┌─────────────────────┐          ┌─────────────────────┐
│   Device A (Owner)  │          │   Device B (Receiver) │
└─────────┬───────────┘          └─────────┬───────────┘
          │                                 │
          │  Opens ShareInitDrawer         │
          │  Taps "Generate Share Link"    │
          │                                 │
          │  1. Generates code (e.g. K7X2-9FQ4-MT31)
          │  2. Generates random password   │
          │  3. Encrypts ShareInit with password
          │  4. POST /link/me → saves to DB │
          │                                 │
          │  Displays:                      │
          │  - Link code                    │
          │  - Password (plain text)        │
          │  - Expiry time                  │
          │                                 │
          │  User shares code + password   │  User receives code + password
          │  via external channel          │  via external channel
          │                                 │
          │                                 │  Opens ShareInitDrawer
          │                                 │  Taps "Enter a link"
          │                                 │
          │                                 │  Enters code + password
          │                                 │  GET /link/lookup/:code
          │                                 │  Decrypts payload locally
          │                                 │  Validates device ≠ own
          │                                 │  Saves to local storage
          │                                 │
          │                                 │  Same QR flow from here:
          │                                 │  mode switches to "request"
          │                                 │  generates X25519 key pair
          │                                 │  POST /shares/init-request
          │                                 │  polls for approval…
          └─────────────────────────────────┴──────────────────────────┘
```

**Key characteristics:**
- Remote / asynchronous — works across distances.
- Slower — ~1 hour active window.
- Password required — user must manually enter code + password.
- Link persisted in local storage — survives app restarts.
- If the user leaves and returns, the existing link is loaded from local storage automatically.
- Link can be refreshed (regenerated) at any time.

### Local Storage

Share links are persisted in the browser's key-value store (SQLite on native, `localStorage` on web) under the key `beacon__share_link`:

```json
{
    "code": "K7X2-9FQ4-MT31",
    "password": "ABCD1234EFGH",
    "expires_at_ms": 1701956400000,
    "payload": "01abcdef..."
}
```

When the drawer opens:
1. The store is checked for a valid (non-expired) link.
2. If found, it is loaded and decrypted — the QR code displays automatically.
3. If not found or expired, a "Generate Share Link" button is shown instead.

---

## API Endpoints

All endpoints require a valid Firebase session token (via `sessionAuthMiddleware`).

Full routes: [`server/routes/share.route.ts`](../server/routes/share.route.ts)

### Share Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/shares/for/:acting_device_id/:location_since` | Get active shares for/to a device |
| `GET` | `/api/shares/exists` | Verify a device by exchange key |
| `POST` | `/api/shares/init-request` | Initiate a share request (QR flow) |
| `GET` | `/api/shares/poll-request/:acting_device_id` | Poll for incoming requests (approver) |
| `POST` | `/api/shares/approve-request/:fromId/:toId` | Approve a request, creates `LocationShare` |
| `GET` | `/api/shares/poll-approval/:actingId/:fromId` | Poll for approval status (requester) |
| `POST` | `/api/shares/location` | Submit encrypted location update |

### Link Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/link/me` | Get current share link for authenticated device |
| `POST` | `/api/link/me` | Create or regenerate share link |
| `GET` | `/api/link/lookup/:code` | Lookup link by public code (self-cleans expired) |

---

## Security Considerations

1. **End-to-end encryption**: Location payloads are encrypted with the `groupKey` on the sender's device and decrypted on the receiver's device. The server never sees plaintext locations.

2. **Key exchange**: X25519 ECDH ensures forward secrecy — compromise of long-term Ed25519 keys does not reveal past `groupKey` values.

3. **Link password**: The password is never transmitted to the server. It is generated client-side and only the encrypted blob is stored server-side.

4. **Password stretching**: 10,000 SHA-256 iterations make brute-force attacks expensive (~100k guesses/second on typical hardware).

5. **AEAD authentication**: XChaCha20-Poly1305 provides both confidentiality and integrity — tampered ciphertexts are rejected without leaking whether the password was wrong.

6. **Ephemeral requests**: `ShareRequest` records are deleted immediately after use, limiting the window for replay attacks.

7. **Share revocation**: Any device can revoke a share by setting `revoked_at` on the `LocationShare` record. Revoked shares are excluded from queries but remain in the database for audit purposes.

8. **Location history pruning**: Only the most recent ~20 location updates are retained per share, reducing attack surface and storage.
