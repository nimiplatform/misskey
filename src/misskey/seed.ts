import type {
  Antenna,
  ClipFolder,
  MisskeyNote,
  MisskeyProfile,
  MisskeyWorkspaceState,
} from './types';

export const MISSKEY_STORAGE_KEY = 'misskey-nimi-studio-v1';

export const DEFAULT_REACTION_PALETTE: readonly string[] = Object.freeze([
  '💚',
  '🎉',
  '✨',
  '🚀',
  '🔥',
  '👀',
  '🍜',
  '🐱',
  '💡',
  '🙌',
  '🎵',
  '🌸',
]);

export const DEFAULT_PROFILE: MisskeyProfile = Object.freeze({
  handle: '@aoi@misskey.local',
  displayName: 'Aoi · Local Studio',
  bio: 'Crafting joyful MFM notes, custom emoji sheets, and calm Fediverse antennas offline.',
  avatarEmoji: '🌿',
  avatarBg: '#86b300',
  host: 'misskey.local',
});

export function createStarterClips(): ClipFolder[] {
  return [
    {
      id: 'clip-fediverse-craft',
      name: 'Fediverse Craft',
      description: 'Local-first social UX, ActivityPub notes, and joyful Misskey builds.',
      accent: '#86b300',
      icon: '🌿',
      isPublic: true,
      createdAt: '2026-12-01T09:00:00.000Z',
    },
    {
      id: 'clip-mfm-showcase',
      name: 'MFM Showcase',
      description: 'Expressive typography, sparkle tags, spoilers, and playful animations.',
      accent: '#e87234',
      icon: '✨',
      isPublic: true,
      createdAt: '2026-12-04T14:30:00.000Z',
    },
    {
      id: 'clip-indie-web',
      name: 'Indie Web & ActivityPub',
      description: 'Federation thoughts, community cafés, and open archive standards.',
      accent: '#298fa8',
      icon: '📡',
      isPublic: true,
      createdAt: '2026-12-08T19:15:00.000Z',
    },
  ];
}

export function createStarterAntennas(): Antenna[] {
  return [
    {
      id: 'ant-mfm-ui',
      name: 'MFM & Creative UI',
      description: 'Tracks MFM tips, jelly/sparkle flourishes, emoji packs, and cozy UI craft.',
      icon: '✨',
      includeKeywords: ['mfm', 'jelly', 'sparkle', 'emoji', 'design', 'pixelart'],
      excludeKeywords: ['spoiler-mute'],
    },
    {
      id: 'ant-activitypub',
      name: 'ActivityPub & Indie Web',
      description: 'Follows federation architecture, local-first tools, and Misskey ecosystem threads.',
      icon: '📡',
      includeKeywords: ['activitypub', 'fediverse', 'indieweb', 'localfirst', 'misskey'],
      excludeKeywords: ['spam'],
    },
    {
      id: 'ant-calm-daily',
      name: 'Calm Daily & Craft',
      description: 'Ramen walks, modular synths, sci-fi zines, and quiet evening check-ins.',
      icon: '🍵',
      includeKeywords: ['daily', 'coffee', 'books', 'calmweb', 'music', 'tokyo'],
      excludeKeywords: ['doomscroll'],
    },
  ];
}

export function createStarterNotes(): MisskeyNote[] {
  return [
    {
      id: 'note-welcome-studio',
      author: {
        handle: '@aoi@misskey.local',
        displayName: 'Aoi · Local Studio',
        avatarEmoji: '🌿',
        avatarBg: '#86b300',
        host: 'misskey.local',
        isLocal: true,
        roleBadge: 'Studio',
      },
      text:
        'Welcome to $[sparkle ✨ Misskey Local Studio]! Draft expressive notes in $[fg.color=86b300 neon lime], wire custom **Antennas**, organize **Clips**, and export your entire timeline as ActivityPub JSON anytime.\n\nTry clicking a reaction below or filtering by #Misskey #Fediverse #MFM!',
      visibility: 'public',
      status: 'published',
      createdAt: '2026-12-18T21:40:00.000Z',
      reactions: { '💚': 18, '✨': 12, '🎉': 9, '🚀': 5 },
      myReactions: ['💚'],
      renoteCount: 6,
      replyCount: 4,
      tags: ['misskey', 'fediverse', 'mfm'],
      clipIds: ['clip-fediverse-craft', 'clip-mfm-showcase'],
    },
    {
      id: 'note-mfm-poll',
      author: {
        handle: '@mikan@io.fediverse.cafe',
        displayName: 'Mikan Design',
        avatarEmoji: '🍊',
        avatarBg: '#e87234',
        host: 'io.fediverse.cafe',
      },
      text:
        'Friday typography check-in! Which **MFM flourish** brings the most joy to your timeline without overwhelming the feed? #MFM #Design',
      visibility: 'public',
      status: 'published',
      createdAt: '2026-12-18T20:15:00.000Z',
      reactions: { '✨': 11, '👀': 6, '💡': 4 },
      myReactions: [],
      renoteCount: 3,
      replyCount: 7,
      poll: {
        multiple: false,
        expiresAt: '2026-12-25T20:15:00.000Z',
        choices: [
          { id: 'c1', text: '$[jelly Jelly bounce] for celebrations', votes: 24 },
          { id: 'c2', text: '$[sparkle Sparkle glow] on big milestones', votes: 31 },
          { id: 'c3', text: '?<Click-to-reveal spoilers>? for punchlines', votes: 19 },
          { id: 'c4', text: 'Crisp inline code & clean quotes', votes: 14 },
        ],
      },
      tags: ['mfm', 'design'],
      clipIds: ['clip-mfm-showcase'],
    },
    {
      id: 'note-synth-cw',
      author: {
        handle: '@ren@synth.garden',
        displayName: 'Ren Takahashi',
        avatarEmoji: '🎛️',
        avatarBg: '#298fa8',
        host: 'synth.garden',
      },
      cw: 'Weekend modular synth patch + pour-over coffee breakdown',
      text:
        'Dialed in a warm $[jelly wobbly bassline] using `osc1.detune = +7` and a tape delay loop while brewing washed Ethiopian pour-over.\n\n> Analog drift + rain on the window is unbeatable creative fuel.\n\n#Music #Modular #Coffee #Daily',
      visibility: 'public',
      status: 'published',
      createdAt: '2026-12-18T18:50:00.000Z',
      reactions: { '🎵': 15, '🔥': 8, '💚': 6 },
      myReactions: [],
      renoteCount: 4,
      replyCount: 5,
      mediaCard: {
        id: 'media-synth-desk',
        title: 'Modular Desk Session · 118 BPM',
        alt: 'Warm desk lamp over a compact eurorack skiff and ceramic coffee dripper',
        accent: '#298fa8',
        aspect: 'landscape',
        badge: 'Audio Patch',
      },
      tags: ['music', 'modular', 'coffee', 'daily'],
      clipIds: [],
    },
    {
      id: 'note-indieweb-cafe',
      author: {
        handle: '@haruka@indieweb.social',
        displayName: 'Haruka Sato',
        avatarEmoji: '📡',
        avatarBg: '#229e82',
        host: 'indieweb.social',
      },
      text:
        'Big shoutout to @syuilo@misskey.io and everyone keeping small community instances thriving.\n\n> Small federated servers feel like neighborhood cafés where people actually remember what you are building.\n\n#ActivityPub #IndieWeb #Fediverse',
      visibility: 'public',
      status: 'published',
      createdAt: '2026-12-18T16:25:00.000Z',
      reactions: { '💚': 27, '🙌': 14, '✨': 8 },
      myReactions: ['🙌'],
      renoteCount: 11,
      replyCount: 6,
      tags: ['activitypub', 'indieweb', 'fediverse'],
      clipIds: ['clip-indie-web'],
    },
    {
      id: 'note-ramen-spoiler',
      author: {
        handle: '@sora@tokyo.cafe',
        displayName: 'Sora Walklog',
        avatarEmoji: '🍜',
        avatarBg: '#c9881b',
        host: 'tokyo.cafe',
      },
      text:
        'Found the brightest bowl of $[fg.color=e87234 yuzu shio ramen] after tonight’s drizzle.\n\n?<Secret alley tip: third lantern past the Shimokitazawa vinyl shop, counter seat #4!>?\n\n#Tokyo #Daily #Food',
      visibility: 'public',
      status: 'published',
      createdAt: '2026-12-18T13:10:00.000Z',
      reactions: { '🍜': 22, '👀': 9, '🔥': 7 },
      myReactions: [],
      renoteCount: 2,
      replyCount: 8,
      mediaCard: {
        id: 'media-ramen-bowl',
        title: 'Shimokitazawa Midnight Yuzu Shio',
        alt: 'Steaming golden broth with charred chashu, yuzu peel, and crisp negi',
        accent: '#e87234',
        aspect: 'landscape',
        badge: 'Photo Card',
      },
      tags: ['tokyo', 'daily', 'food'],
      clipIds: [],
    },
    {
      id: 'note-localfirst-code',
      author: {
        handle: '@aoi@misskey.local',
        displayName: 'Aoi · Local Studio',
        avatarEmoji: '🌿',
        avatarBg: '#86b300',
        host: 'misskey.local',
        isLocal: true,
      },
      text:
        'Zero-bloat MFM parser benchmarked at **< 0.4ms** per note in pure TypeScript:\n```ts\nconst ast = parseMfm("$[sparkle hello] #Misskey");\nexpect(ast.some(n => n.type === "fn")).toBe(true);\n```\nOwn your notes locally, export open JSON whenever you want. #LocalFirst #TypeScript #OpenSource',
      visibility: 'public',
      status: 'published',
      createdAt: '2026-12-18T10:05:00.000Z',
      reactions: { '🚀': 16, '💡': 10, '💚': 12 },
      myReactions: [],
      renoteCount: 5,
      replyCount: 3,
      tags: ['localfirst', 'typescript', 'opensource'],
      clipIds: ['clip-fediverse-craft', 'clip-indie-web'],
    },
    {
      id: 'note-weekend-multi-poll',
      author: {
        handle: '@kuro@makers.zone',
        displayName: 'Kuro Craft',
        avatarEmoji: '🛠️',
        avatarBg: '#5b6ee1',
        host: 'makers.zone',
      },
      text:
        'Multi-choice check: what cozy project are you tinkering on this weekend? #Fediverse #BuildInPublic #MFM',
      visibility: 'public',
      status: 'published',
      createdAt: '2026-12-17T22:30:00.000Z',
      reactions: { '🎉': 9, '🚀': 7, '🙌': 5 },
      myReactions: [],
      renoteCount: 3,
      replyCount: 9,
      poll: {
        multiple: true,
        choices: [
          { id: 'w1', text: 'Custom MFM theme & lime palette tweaks', votes: 17 },
          { id: 'w2', text: 'ActivityPub archive exporter', votes: 13 },
          { id: 'w3', text: 'Pixel-art custom reaction emoji pack', votes: 29 },
          { id: 'w4', text: 'Offline personal zine & Clip curation', votes: 11 },
        ],
      },
      tags: ['fediverse', 'buildinpublic', 'mfm'],
      clipIds: ['clip-fediverse-craft'],
    },
    {
      id: 'note-pixel-emoji-drop',
      author: {
        handle: '@yuzu@pixel.club',
        displayName: 'Yuzu Pixelworks',
        avatarEmoji: '🐱',
        avatarBg: '#86b300',
        host: 'pixel.club',
      },
      text:
        'Just finished drawing 24 fresh reaction icons in a $[fg.color=229e82 crisp mint palette]—including one $[shake wildly caffeinated pixel cat]!\n\nDrop your favorite reaction below if you want the sprite sheet. #PixelArt #Emoji #Misskey',
      visibility: 'public',
      status: 'published',
      createdAt: '2026-12-17T18:15:00.000Z',
      reactions: { '🐱': 34, '✨': 19, '💚': 16, '🎉': 11 },
      myReactions: ['🐱'],
      renoteCount: 14,
      replyCount: 12,
      mediaCard: {
        id: 'media-emoji-sheet',
        title: 'Emoji Sheet v3 · 24 Hand-Drawn Icons',
        alt: 'Grid of lime-green and mint pixel art cats, sparkles, teacups, and celebration stars',
        accent: '#86b300',
        aspect: 'banner',
        badge: 'Sprite Pack',
      },
      tags: ['pixelart', 'emoji', 'misskey'],
      clipIds: ['clip-mfm-showcase'],
    },
    {
      id: 'note-calm-garden',
      author: {
        handle: '@aoi@misskey.local',
        displayName: 'Aoi · Local Studio',
        avatarEmoji: '🌿',
        avatarBg: '#86b300',
        host: 'misskey.local',
        isLocal: true,
      },
      text:
        'Repotted the rosemary on the balcony, steeped genmaicha, and turned off all notification badges for the evening. *Quiet software feels so good.* #CalmWeb #Daily',
      visibility: 'home',
      status: 'published',
      createdAt: '2026-12-17T14:40:00.000Z',
      reactions: { '🌸': 13, '💚': 9 },
      myReactions: [],
      renoteCount: 1,
      replyCount: 2,
      tags: ['calmweb', 'daily'],
      clipIds: [],
    },
    {
      id: 'note-scifi-bookclub',
      author: {
        handle: '@lin@bookish.pub',
        displayName: 'Lin · Zine Club',
        avatarEmoji: '📚',
        avatarBg: '#9b59b6',
        host: 'bookish.pub',
      },
      cw: 'Spoilers for “Orbital Relay” final chapter',
      text:
        'Finally finished tonight’s Fediverse book club pick! The reveal that ?<the abandoned coastal lighthouse was actually a deep-space relay antenna>? gave me chills.\n\n**Rating:** 5/5 sunlit pages. #Books #SciFi #Reading',
      visibility: 'public',
      status: 'published',
      createdAt: '2026-12-17T09:20:00.000Z',
      reactions: { '💡': 8, '✨': 10, '👀': 6 },
      myReactions: [],
      renoteCount: 2,
      replyCount: 5,
      tags: ['books', 'scifi', 'reading'],
      clipIds: ['clip-indie-web'],
    },
    // Starter draft & scheduled entries (shown in Scheduled & Drafts tab)
    {
      id: 'note-draft-mfm-guide',
      author: {
        handle: '@aoi@misskey.local',
        displayName: 'Aoi · Local Studio',
        avatarEmoji: '🌿',
        avatarBg: '#86b300',
        host: 'misskey.local',
        isLocal: true,
      },
      text:
        'Drafting a quick MFM cheat-sheet thread for newcomers:\n- `$[fg.color=86b300 text]` for Misskey lime\n- `$[jelly text]` for joyful bounce\n- `?<secret>?` for inline spoilers\n\n#MFM #Misskey',
      visibility: 'public',
      status: 'draft',
      createdAt: '2026-12-18T22:00:00.000Z',
      reactions: {},
      myReactions: [],
      renoteCount: 0,
      replyCount: 0,
      tags: ['mfm', 'misskey'],
      clipIds: [],
    },
    {
      id: 'note-scheduled-sunday-digest',
      author: {
        handle: '@aoi@misskey.local',
        displayName: 'Aoi · Local Studio',
        avatarEmoji: '🌿',
        avatarBg: '#86b300',
        host: 'misskey.local',
        isLocal: true,
      },
      text:
        '$[sparkle Sunday Fediverse Digest]: collecting our favorite IndieWeb essays, pixel emoji drops, and cozy synth patches from this week! #Fediverse #IndieWeb',
      visibility: 'public',
      status: 'scheduled',
      scheduledFor: '2026-12-20T16:00:00.000Z',
      createdAt: '2026-12-18T22:05:00.000Z',
      reactions: {},
      myReactions: [],
      renoteCount: 0,
      replyCount: 0,
      tags: ['fediverse', 'indieweb'],
      clipIds: [],
    },
  ];
}

export function createStarterWorkspace(): MisskeyWorkspaceState {
  return {
    version: 1,
    profile: DEFAULT_PROFILE,
    notes: createStarterNotes(),
    antennas: createStarterAntennas(),
    clips: createStarterClips(),
    customReactionPalette: DEFAULT_REACTION_PALETTE,
  };
}

export function loadWorkspaceFromStorage(): MisskeyWorkspaceState {
  if (typeof window === 'undefined' || !window.localStorage) {
    return createStarterWorkspace();
  }
  try {
    const raw = window.localStorage.getItem(MISSKEY_STORAGE_KEY);
    if (!raw) return createStarterWorkspace();
    const parsed = JSON.parse(raw) as Partial<MisskeyWorkspaceState>;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.notes)) {
      return createStarterWorkspace();
    }
    return {
      version: 1,
      profile: parsed.profile ?? DEFAULT_PROFILE,
      notes: parsed.notes,
      antennas: Array.isArray(parsed.antennas) ? parsed.antennas : createStarterAntennas(),
      clips: Array.isArray(parsed.clips) ? parsed.clips : createStarterClips(),
      customReactionPalette: Array.isArray(parsed.customReactionPalette)
        ? parsed.customReactionPalette
        : DEFAULT_REACTION_PALETTE,
    };
  } catch {
    return createStarterWorkspace();
  }
}

export function saveWorkspaceToStorage(state: MisskeyWorkspaceState): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(MISSKEY_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota exceptions cleanly.
  }
}
