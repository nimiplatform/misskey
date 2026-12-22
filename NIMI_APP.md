# Misskey — Real Fediverse Companion

Misskey is a native desktop companion for your own [Misskey](https://misskey-hub.net) (or Sharkey / Firefish-compatible) Fediverse instance. Connect directly to a remote (`https://`) or LAN (`http://`) server using an official Misskey API Bearer token (`/api/*`) to read your live **Home** and **Local** timelines, check **Notifications**, search notes on the server, publish notes with visibility scopes and Content Warnings (CW), send real emoji reactions, invoke an on-demand **Fediverse Copilot** (`Alt+M`), and expose live Fediverse access to other local Nimi apps.

This app is a **companion client** — it does not bundle PostgreSQL, Redis, or a Misskey server, and it includes zero fake demo timelines or mock accounts.

## First Steps

1. **Generate a Misskey API token** — Sign in to your Misskey, Sharkey, or Firefish instance in a web browser, open **Settings → API → Generate access token**, and grant permissions for viewing account info, reading timelines/notifications, creating notes, and creating reactions.
2. **Connect your instance** — Launch Misskey in Nimi, enter your instance URL (for example `https://misskey.io` or `http://192.168.1.20:3000`) and your API token, then click **Test Connection** to verify `POST /api/meta` (instance version and `maxNoteTextLength`) and `POST /api/i` (your authenticated account) before clicking **Connect**.
3. **Read, react, search, and publish** — Browse your live **Home Timeline** (`POST /api/notes/timeline`) and **Local Timeline** (`POST /api/notes/local-timeline`) with real Misskey Flavored Markup (MFM) rendering, check **Notifications** (`POST /api/i/notifications`), run server **Search** (`POST /api/notes/search`), add emoji reactions (`POST /api/notes/reactions/create`), and publish notes (`POST /api/notes/create`) with visibility controls (`public`, `home`, `followers`, `specified`), optional Content Warnings (CW), and replies.
4. **Disconnect or switch instances anytime** — Use **Switch Instance** or **Disconnect** in the sidebar to clear your saved token and proxy allowlist on this PC.

## On-Demand Fediverse Copilot (Nimi Runtime)

Press **`Alt+M`** or click **Fediverse Copilot** in the toolbar whenever you want on-demand AI assistance grounded in the real notes loaded from your connected Misskey instance:

- **Timeline Catch-Up Digest** — Summarizes the active Home, Local, or Search timeline citing actual authors and topics without inventing posts.
- **Thread Summary** — Distills a selected note and its reply/renote context into concise takeaways and open questions.
- **Note & Reply Drafting** — Drafts notes or replies strictly respecting your connected instance's real `maxNoteTextLength` (read from `POST /api/meta`), with optional Content Warnings and visibility suggestions. Clicking **Load into Composer** stages the draft in the composer for your explicit review and editing — **AI never auto-publishes notes to your Fediverse instance without your click on Publish Note**.

Reading timelines, checking notifications, searching, reacting, and publishing notes all work directly with your Misskey instance without Nimi sign-in. Connecting Nimi Runtime is only requested on demand when you invoke **Fediverse Copilot** (`composer` slot) or register cross-app integrations.

## Cross-App Fediverse Integration

When connected to Nimi Runtime, Misskey registers `io.github.nimiplatform.misskey.fediverse.v1` backed live by your connected Misskey instance:

- `fediverse.list_timeline` (`read`): reads live Home (`POST /api/notes/timeline`) or Local (`POST /api/notes/local-timeline`) timeline notes from your connected instance.
- `fediverse.search_notes` (`read`): runs server-side note search (`POST /api/notes/search`) on your connected instance.
- `fediverse.create_draft` (`write`): stages a local note draft in `userData/misskey-companion/drafts.json` respecting your instance's `maxNoteTextLength` **without** auto-publishing to the remote Fediverse network. Staged drafts appear in the **Staged Drafts** tab for your review before publishing.

All operations fail closed (`MISSKEY_NOT_CONNECTED`) when no Misskey instance is connected or when invalid inputs are supplied, and they never expose your API token.

## Data Handling & Security

- **Scoped Main-Process Proxy** — All Misskey `/api/*` requests flow through an Electron main-process proxy strictly restricted to your configured instance origin and active session `connectionId` (`403` for any unconfigured host, cloud metadata address, or link-local endpoint; `409` on stale session switches). The proxy injects `Authorization: Bearer <token>` exclusively inside the main process (never from renderer headers or body `i` tokens), strips credential headers (`Authorization`, `Cookie`, `X-Api-Key`, `Proxy-Authorization`) and credential query parameters (`i`, `token`, `api_key`, etc.) on bodyless cross-origin redirects, and rejects (`403`, 0 bytes forwarded) cross-origin `307`/`308` redirects or any cross-origin redirect carrying a request body.
- **Local Storage on This PC** — Your instance URL, instance metadata, verified account summary, allowlist, staged drafts (scoped strictly per instance origin and authenticated account), and encrypted API token are stored inside the Nimi Host profile under `userData/misskey-companion/` (`connection.json`, `proxy-allowlist.json`, and `drafts.json`) via serialized atomic `0600` writes. Your API token is encrypted with OS `safeStorage` and is **never** written in plaintext to disk or browser `localStorage`; if OS credential encryption is unavailable, the token stays in session-only memory and any legacy plaintext token is purged automatically.
- **Zero Publisher Telemetry** — This companion connects solely to the Misskey-compatible instance you configure and collects no analytics, ads, or crash telemetry.

## Limitations

- Requires an existing account and API access token on a reachable Misskey (v13.13+ / v2024+ / v2025+ / v2026+), Sharkey, or Firefish-compatible instance supporting Bearer token auth on `/api/*`.
- Drive file uploads, instance moderation, and server administration should be performed in your instance's web interface.
- Notes you explicitly publish to your Misskey instance follow the visibility and federation rules of that server (including `public` federation across the Fediverse).
- **Fediverse Copilot** requires a text-generation model configured for the `composer` slot in Nimi Runtime.

## Help & Upstream Project

- Misskey Nimi companion issues & support: https://github.com/nimiplatform/misskey/issues
- Upstream Misskey project (AGPL-3.0 License): https://github.com/misskey-dev/misskey
- Misskey Hub documentation: https://misskey-hub.net/en/docs/api/
