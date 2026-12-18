# Misskey

A joyful, local-first Fediverse social studio adapted from Misskey—draft expressive Misskey Flavored Markup (MFM) notes, run interactive polls, react with custom emoji, filter live keyword Antennas, organize Clip folders, and export ActivityPub-compatible archives right on your device with zero login wall.

## What you can do today

- **Browse & Compose on the MFM Timeline**: Start directly in a preloaded 10-note Fediverse studio spanning **Home**, **Antennas**, **Clips**, and **Scheduled & Drafts**. Compose notes with rich MFM quick-insert controls (`**bold**`, `*italic*`, `` `code` ``, `?<spoiler>?`, `$[fg.color=86b300 ...]`, `$[jelly ...]`, `$[shake ...]`, `$[sparkle ...]`), Content Warnings (CW), visibility scopes (`Public`, `Home`, `Followers`, `Specified`), interactive single- or multi-choice polls, media caption cards, and draft or scheduled saves.
- **React & Interact Live**: Toggle custom emoji reactions with live counts, expand or collapse Content Warning panels, reveal inline spoilers, vote in interactive polls, renote posts, and click any `#hashtag` to filter the feed.
- **Curate Antennas & Clips**: Create custom **Antennas** with include and exclude keywords that automatically filter matching timeline notes, and organize favorite posts into color-coded **Clip** folders.
- **Export & Import Open Archives**: Export your local notes, Antennas, and Clips as an **ActivityPub-compatible JSON** (`OrderedCollection`) bundle or a human-readable **Markdown Archive**, and re-import JSON or Markdown archives cleanly with automatic deduplication.
- **Draft & Summarize with AI Fediverse Studio (`fediverse_copilot`)**: Open the on-demand **AI Studio** drawer whenever you want help drafting an expressive MFM note or short thread (with optional CW, hashtags, and suggested reactions) or generating a grounded **Timeline Digest** from your active feed or Antenna—then publish directly to your timeline in one click.
- **Provide Cross-App Notes Access (`io.github.nimiplatform.misskey.notes.v1`)**: When explicitly permitted in Nimi Home Integrations, other local Nimi apps can list notes (`notes.list`) and create local note drafts (`notes.create_draft`) without leaving your workspace.

## Setup and sign-in

- No sign-in, Fediverse instance account, PostgreSQL server, or Nimi PC connection is required to browse notes, render MFM, vote in polls, react with emoji, manage Antennas and Clips, compose drafts, or export and import archives.
- Connecting to Nimi PC is requested only on demand when you run an action inside the **AI Studio** drawer (`fediverse_copilot` slot). Model selection is managed inside the drawer or Nimi Center.

## Data and storage

- All notes, drafts, scheduled entries, poll votes, emoji reactions, Antennas, and Clip folders are stored locally in browser `localStorage` on your device.
- Misskey makes no direct external network requests and collects no telemetry or third-party analytics.
- When you invoke **AI Studio**, only your prompt brief (or the active timeline notes for Timeline Digest) is sent to the model configured for `fediverse_copilot` in Nimi Runtime.
- Export periodic ActivityPub JSON or Markdown backups from the **Archive & Portability** panel to keep portable copies of your work.

## Limits and help

- This local-first adaptation focuses on note authoring, MFM rendering, polls, reactions, Antennas, Clips, offline ActivityPub JSON/Markdown portability, and on-demand AI assistance; upstream PostgreSQL, Redis, live ActivityPub HTTP federation delivery, and multi-user server administration are not bundled.
- AI-generated notes, threads, and timeline digests are drafts for your review before posting or exporting.
- Adapted from the AGPL-3.0-licensed [Misskey](https://github.com/misskey-dev/misskey) project by syuilo and contributors. Report Nimi adaptation issues at [nimiplatform/misskey](https://github.com/nimiplatform/misskey/issues).
