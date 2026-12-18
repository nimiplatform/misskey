export type NoteVisibility = 'public' | 'home' | 'followers' | 'specified';

export type NoteStatus = 'published' | 'draft' | 'scheduled';

export type StudioTab = 'home' | 'antennas' | 'clips' | 'drafts';

export type ThemePreference = 'auto' | 'light' | 'dark';

export interface NoteAuthor {
  readonly handle: string;
  readonly displayName: string;
  readonly avatarEmoji: string;
  readonly avatarBg: string;
  readonly host: string;
  readonly isLocal?: boolean;
  readonly roleBadge?: string;
}

export interface PollChoice {
  readonly id: string;
  readonly text: string;
  readonly votes: number;
  readonly voted?: boolean;
}

export interface NotePoll {
  readonly choices: readonly PollChoice[];
  readonly multiple: boolean;
  readonly expiresAt?: string;
}

export interface MediaCaptionCard {
  readonly id: string;
  readonly title: string;
  readonly alt: string;
  readonly accent: string;
  readonly aspect: 'landscape' | 'square' | 'banner';
  readonly badge?: string;
}

export interface MisskeyNote {
  readonly id: string;
  readonly author: NoteAuthor;
  readonly text: string;
  readonly cw?: string;
  readonly visibility: NoteVisibility;
  readonly status: NoteStatus;
  readonly scheduledFor?: string;
  readonly createdAt: string;
  readonly reactions: Readonly<Record<string, number>>;
  readonly myReactions: readonly string[];
  readonly renoteCount: number;
  readonly renotedByMe?: boolean;
  readonly replyCount: number;
  readonly poll?: NotePoll;
  readonly mediaCard?: MediaCaptionCard;
  readonly tags: readonly string[];
  readonly clipIds: readonly string[];
  readonly aiGenerated?: boolean;
}

export interface Antenna {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly icon: string;
  readonly includeKeywords: readonly string[];
  readonly excludeKeywords: readonly string[];
  readonly caseSensitive?: boolean;
}

export interface ClipFolder {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly accent: string;
  readonly icon: string;
  readonly isPublic: boolean;
  readonly createdAt: string;
}

export interface MisskeyProfile {
  readonly handle: string;
  readonly displayName: string;
  readonly bio: string;
  readonly avatarEmoji: string;
  readonly avatarBg: string;
  readonly host: string;
}

export interface MisskeyWorkspaceState {
  readonly version: 1;
  readonly profile: MisskeyProfile;
  readonly notes: readonly MisskeyNote[];
  readonly antennas: readonly Antenna[];
  readonly clips: readonly ClipFolder[];
  readonly customReactionPalette: readonly string[];
}

export const NOTE_VISIBILITY_META: Readonly<
  Record<NoteVisibility, { readonly label: string; readonly description: string }>
> = Object.freeze({
  public: {
    label: 'Public',
    description: 'Visible on local and federated public timelines',
  },
  home: {
    label: 'Home',
    description: 'Visible on Home timelines and follower feeds',
  },
  followers: {
    label: 'Followers',
    description: 'Shared only with followers',
  },
  specified: {
    label: 'Specified',
    description: 'Direct note visible only to mentioned handles',
  },
});

export function normalizeVisibility(value: unknown): NoteVisibility {
  if (value === 'public' || value === 'home' || value === 'followers' || value === 'specified') {
    return value;
  }
  return 'public';
}

export function normalizeStatus(value: unknown): NoteStatus {
  if (value === 'published' || value === 'draft' || value === 'scheduled') {
    return value;
  }
  return 'published';
}
