> **Independent Nimi adaptation** of [misskey-dev/misskey](https://github.com/misskey-dev/misskey)
>
> Nimi maintains this unofficial fork. No upstream endorsement is implied. [Report issues with this version to Nimi](https://github.com/nimiplatform/misskey/issues).
>
> Upstream maintainers are welcome to take over the integration. We honor requests to remove it even when the license allows continued use. [Adaptation policy](https://github.com/nimiplatform/nimi/blob/main/OPEN_SOURCE_ADAPTATIONS.md) · [ecosystem@nimi.ai](mailto:ecosystem@nimi.ai)

# Misskey — Real Fediverse Companion (Nimi Desktop)

A native Electron desktop companion for your own [Misskey](https://github.com/misskey-dev/misskey), Sharkey, or Firefish-compatible Fediverse instance over the official Misskey RPC-style REST API (`/api/*`, Bearer token auth).

- **Upstream Repository**: `https://github.com/misskey-dev/misskey`
- **Upstream Baseline Commit**: `89f86ab` (`2026.12.1-beta.0`)
- **License**: GNU Affero General Public License v3.0 ([LICENSE](./LICENSE))

## Architecture

- **Zero Fake Simulators**: Connects directly to the user's own `https://` or LAN `http://` Misskey instance. No bundled PostgreSQL/Redis server and no fake demo timelines.
- **Scoped Main-Process Proxy (`src-electron/misskey-proxy.ts`)**:
  - Persists instance config and encrypted Bearer token (`safeStorage` when available, `0600` fallback) under `userData/misskey-companion/`.
  - Strictly enforces a single-origin allowlist (`403` for unconfigured hosts, cloud metadata, and link-local addresses).
  - Injects `Authorization: Bearer <token>` only in main process, strips credentials on bodyless cross-origin redirects, and fails closed (`403`, 0 bytes forwarded) on cross-origin redirects carrying a request body.
- **Official Misskey `/api/*` Endpoints**: `/api/meta`, `/api/i`, `/api/notes/timeline`, `/api/notes/local-timeline`, `/api/notes/search`, `/api/notes/create`, `/api/notes/reactions/create`, `/api/notes/reactions/delete`, and `/api/i/notifications`.
- **Non-Intrusive Nimi v2 Integration**:
  - Empty sibling `<nimi-shell app-id="io.github.nimiplatform.misskey"></nimi-shell>` outside `#root`.
  - On-demand **Fediverse Copilot** (`Alt+M`, `composer` / `text.generate` slot) for grounded timeline digests, thread summaries, and note/reply drafting respecting `maxNoteTextLength` (populates composer for explicit user review; never auto-publishes).
  - Cross-app provider `io.github.nimiplatform.misskey.fediverse.v1` (`fediverse.list_timeline`, `fediverse.search_notes`, `fediverse.create_draft`).

## Development & Verification

```bash
pnpm install
pnpm run typecheck
pnpm run test:app
pnpm run build
pnpm run build:electron
pnpm exec nimi-app sync
pnpm exec nimi-app check
```
