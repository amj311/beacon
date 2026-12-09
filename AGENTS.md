# AGENTS.md — Beacon

## Quick Reference — What to Read

| Topic | File |
|-------|------|
| Over-the-air updates (Capgo encrypted bundles) | [OTA.md](./docs/OTA.md) |
| Device linking (QR codes, share links, crypto handshake) | [DEVICE_LINKING.md](./docs/DEVICE_LINKING.md) |
| Location tracking and geofence alerts | [TRACKING.md](./docs/TRACKING.md) |
| Database schema and types | [prisma/schema.prisma](./prisma/schema.prisma) |
| Client crypto utilities | [core/utils/crypto.ts](./core/utils/crypto.ts) |
| Server share routes | [server/routes/share.route.ts](./server/routes/share.route.ts) |
| Server share service | [server/services/ShareService.ts](./server/services/ShareService.ts) |
| Auth / session middleware | [server/services/SessionService.ts](./server/services/SessionService.ts) |

## Project Overview

**Beacon** is a cross-platform location-sharing app built as a PWA with native mobile support via Capacitor. Two linked devices exchange encrypted location updates end-to-end — the server never sees plaintext locations. Devices discover each other through either **QR codes** (proximity, fast) or **share links** (remote, code + password).

## Tech Stack

| Layer | Technology |
|-------|-----------|
| **Package Manager** | Yarn |
| **Frontend** | Vue 3 (Composition API), Pinia stores, PrimeVue UI |
| **Build** | Vite, TypeScript |
| **Native** | Capacitor 8 (Android), SQLite for local key-value store |
| **Backend** | Node.js, Fastify 5, tsx (TS runner) |
| **Database** | PostgreSQL, Prisma ORM |
| **Auth** | Firebase Admin (ID token validation, session management) |
| **Crypto** | `@noble/curves` (Ed25519, X25519), `@noble/ciphers` (XChaCha20-Poly1305), `@scure/bip39` (mnemonic recovery) |
| **OTA Updates** | Capgo v2 encrypted bundles |

## Project Layout

```
├── app/                      # Vue 3 frontend
│   ├── App.vue               # Root component
│   ├── main.ts               # Entry point
│   ├── router/               # Vue Router config
│   ├── services/             # API clients, auth, storage
│   ├── stores/               # Pinia stores (shares, map, geofences, etc.)
│   ├── components/           # Vue components (drawers, modals, QR, etc.)
│   ├── utils/                # Frontend utilities (debounce, icons, etc.)
│   └── views/                # Page-level components
│
├── server/                   # Fastify backend
│   ├── index.ts              # Server entry, middleware setup
│   ├── routes/               # Route handlers (auth, device, share, user)
│   ├── services/             # Business logic (ShareService, DeviceService, etc.)
│   ├── utils/                # Server utilities
│   └── certs/                # TLS certificates
│
├── core/                     # Shared between client and server
│   ├── models/               # TypeScript types (Device, LocationShare, etc.)
│   └── utils/                # Shared utilities (crypto, geo, time, etc.)
│
├── prisma/                   # Database
│   ├── schema.prisma         # Schema definition
│   └── client.ts             # Prisma client singleton
│
├── android/                  # Capacitor Android native project
├── capacitor.config.ts       # Capacitor + Capgo config
├── docker-compose*.yml       # Docker configs for dev/prod
└── *.md                      # Documentation (this file, OTA, linking, alerts)
```

## Key Conventions

- **E2E encryption**: All location payloads are encrypted client-side with a shared `groupKey`. The server only stores ciphertext.
- **One-way shares**: Each direction of sharing is a separate `LocationShare` record. Revocation is soft (`revoked_at`).
- **Time in seconds**: Database timestamps for share links use Unix seconds (`Int`) to avoid 32-bit overflow. Conversion happens in `ShareService`.
- **Local storage keys**: Prefixed with `beacon__` (e.g., `beacon__share_link`, `beacon__linked_devices`).
- **Route registration**: Routes are registered as Fastify plugins with `done` callback pattern.
- **Session auth**: All routes require a Firebase ID token validated by `sessionAuthMiddleware` in `index.ts`.
- **Location history**: Only the most recent ~20 updates per share are retained; oldest are pruned on insert.
