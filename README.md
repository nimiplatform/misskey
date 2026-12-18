# Misskey (Nimi Local-First Fediverse Studio)

A fast, self-contained, local-first Fediverse social studio adapted from [Misskey](https://github.com/misskey-dev/misskey) for Nimi (`managed-web` + `web`).

- **Upstream Repository**: `https://github.com/misskey-dev/misskey`
- **Upstream Baseline Commit**: `89f86ab` (`2026.12.1-beta.0`)
- **License**: GNU Affero General Public License v3.0 ([LICENSE](./LICENSE))

## Features

- **MFM Parser & Renderer**: Bold, italic, strikethrough, inline & fenced code, blockquotes, clickable hashtags, `@mentions`, interactive `?<spoilers>?`, and MFM functions (`$[fg.color=...]`, `$[bg.color=...]`, `$[jelly]`, `$[shake]`, `$[sparkle]`, `$[blur]`).
- **Multi-Tab Fediverse Studio**: `Home`, `Antennas`, `Clips`, and `Scheduled & Drafts` with Misskey's signature neon-lime (`#86b300` / `#9cc900`) translucent card aesthetic and `surface_tone: auto`.
- **Interactive Composer**: MFM quick-insert bar, Content Warning (CW), visibility selector, poll builder, media caption cards, and Save Draft / Schedule / Publish.
- **Offline Portability**: ActivityPub-compatible JSON (`OrderedCollection`) and Markdown Archive export/import backed by `localStorage`.
- **Non-Intrusive Nimi v2 Integration**: Empty sibling `<nimi-shell>`, on-demand **AI Fediverse Studio** drawer (`fediverse_copilot` text slot), passive lifecycle state retention, and `io.github.nimiplatform.misskey.notes.v1` cross-app provider (`notes.list`, `notes.create_draft`).

## Development

```bash
pnpm install
pnpm exec nimi-app sync
pnpm run dev:web        # Dev server at http://127.0.0.1:4489
pnpm run typecheck
pnpm test
pnpm run build
pnpm run build:web
pnpm exec nimi-app check --json
pnpm exec nimi-app pack --target desktop-universal --json
```
