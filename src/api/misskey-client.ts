export type MisskeyNoteVisibility = 'public' | 'home' | 'followers' | 'specified';

export const MISSKEY_CONNECTION_ID_HEADER = 'x-misskey-connection-id';

export interface MisskeyInstanceMeta {
  readonly name: string | null;
  readonly shortName?: string | null;
  readonly version: string | null;
  readonly uri?: string | null;
  readonly description?: string | null;
  readonly maxNoteTextLength: number;
  readonly iconUrl?: string | null;
  readonly themeColor?: string | null;
  readonly maintainerName?: string | null;
}

export interface MisskeyUserLite {
  readonly id: string;
  readonly name: string | null;
  readonly username: string;
  readonly host: string | null;
  readonly avatarUrl?: string | null;
  readonly isBot?: boolean;
  readonly isCat?: boolean;
  readonly instance?: {
    readonly name?: string | null;
    readonly softwareName?: string | null;
    readonly softwareVersion?: string | null;
    readonly iconUrl?: string | null;
    readonly themeColor?: string | null;
  } | null;
}

export interface MisskeyMeDetailed extends MisskeyUserLite {
  readonly description?: string | null;
  readonly notesCount?: number;
  readonly followersCount?: number;
  readonly followingCount?: number;
  readonly isAdmin?: boolean;
  readonly isModerator?: boolean;
}

export interface MisskeyDriveFile {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly size?: number;
  readonly url?: string | null;
  readonly thumbnailUrl?: string | null;
  readonly comment?: string | null;
  readonly isSensitive?: boolean;
}

export interface MisskeyNote {
  readonly id: string;
  readonly createdAt: string;
  readonly userId: string;
  readonly user: MisskeyUserLite;
  readonly text: string | null;
  readonly cw: string | null;
  readonly visibility: MisskeyNoteVisibility;
  readonly localOnly?: boolean;
  readonly renoteCount: number;
  readonly repliesCount: number;
  readonly reactions: Readonly<Record<string, number>>;
  readonly reactionEmojis?: Readonly<Record<string, string>>;
  readonly myReaction?: string | null;
  readonly tags?: readonly string[];
  readonly replyId?: string | null;
  readonly renoteId?: string | null;
  readonly reply?: MisskeyNote | null;
  readonly renote?: MisskeyNote | null;
  readonly files?: readonly MisskeyDriveFile[];
  readonly uri?: string | null;
  readonly url?: string | null;
}

export interface MisskeyNotification {
  readonly id: string;
  readonly createdAt: string;
  readonly type: string;
  readonly isRead?: boolean;
  readonly userId?: string | null;
  readonly user?: MisskeyUserLite | null;
  readonly note?: MisskeyNote | null;
  readonly reaction?: string | null;
}

export interface MisskeyTimelineRequest {
  readonly limit?: number;
  readonly untilId?: string;
  readonly sinceId?: string;
  readonly withFiles?: boolean;
  readonly signal?: AbortSignal;
}

export interface MisskeySearchNotesRequest {
  readonly query: string;
  readonly limit?: number;
  readonly offset?: number;
  readonly host?: string;
  readonly signal?: AbortSignal;
}

export interface MisskeyCreateNoteRequest {
  readonly text: string;
  readonly cw?: string | null;
  readonly visibility?: MisskeyNoteVisibility;
  readonly visibleUserIds?: readonly string[];
  readonly localOnly?: boolean;
  readonly replyId?: string | null;
  readonly renoteId?: string | null;
  readonly signal?: AbortSignal;
}

export interface MisskeyCreateNoteResponse {
  readonly createdNote: MisskeyNote;
}

export class MisskeyApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'MisskeyApiError';
    this.status = status;
    this.code = code;
  }
}

export interface MisskeyClient {
  readonly proxyBaseUrl: string;
  readonly connectionId?: string;
  readonly getMeta: (opts?: { readonly signal?: AbortSignal }) => Promise<MisskeyInstanceMeta>;
  readonly getMe: (opts?: { readonly signal?: AbortSignal }) => Promise<MisskeyMeDetailed>;
  readonly getHomeTimeline: (opts?: MisskeyTimelineRequest) => Promise<MisskeyNote[]>;
  readonly getLocalTimeline: (opts?: MisskeyTimelineRequest) => Promise<MisskeyNote[]>;
  readonly searchNotes: (opts: MisskeySearchNotesRequest) => Promise<MisskeyNote[]>;
  readonly createNote: (input: MisskeyCreateNoteRequest) => Promise<MisskeyCreateNoteResponse>;
  readonly createReaction: (noteId: string, reaction: string) => Promise<void>;
  readonly deleteReaction: (noteId: string) => Promise<void>;
  readonly getNotifications: (opts?: {
    readonly limit?: number;
    readonly untilId?: string;
    readonly markAsRead?: boolean;
    readonly signal?: AbortSignal;
  }) => Promise<MisskeyNotification[]>;
}

export interface MisskeyClientOptions {
  readonly fetchImpl?: typeof fetch;
  readonly connectionId?: string;
}

/**
 * Rewrites same-origin media/avatar URLs from the configured Misskey server through
 * the scoped main-process proxy. Returns null for external/unconfigured origins so
 * the renderer never bypasses the single-origin proxy policy.
 */
export function resolveSameOriginMediaUrl(
  rawUrl: string | null | undefined,
  serverOrigin: string,
  proxyBaseUrl: string,
): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return null;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.origin !== serverOrigin) {
      return null;
    }
    const base = proxyBaseUrl.replace(/\/+$/u, '');
    return `${base}${parsed.pathname}${parsed.search}`;
  } catch {
    return null;
  }
}

export function formatUserHandle(user: Pick<MisskeyUserLite, 'username' | 'host'>): string {
  return user.host ? `@${user.username}@${user.host}` : `@${user.username}`;
}

export function createMisskeyClient(
  proxyBaseUrl: string,
  fetchImplOrOptions?: typeof fetch | MisskeyClientOptions,
): MisskeyClient {
  const fetchImpl =
    typeof fetchImplOrOptions === 'function'
      ? fetchImplOrOptions
      : (fetchImplOrOptions?.fetchImpl ?? globalThis.fetch.bind(globalThis));
  const connectionId =
    typeof fetchImplOrOptions === 'function' ? undefined : fetchImplOrOptions?.connectionId;
  const base = proxyBaseUrl.replace(/\/+$/u, '');

  async function postJson<T>(
    endpoint: string,
    body: Record<string, unknown>,
    expectEmpty = false,
    signal?: AbortSignal,
  ): Promise<T> {
    const headers: Record<string, string> = {
      accept: 'application/json',
      'content-type': 'application/json',
    };
    if (connectionId) {
      headers[MISSKEY_CONNECTION_ID_HEADER] = connectionId;
    }
    const res = await fetchImpl(`${base}${endpoint}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    });

    if (!res.ok) {
      let message = `Misskey API ${endpoint} failed (HTTP ${res.status})`;
      let code: string | undefined;
      try {
        const text = (await res.text()).trim();
        if (text) {
          try {
            const parsed = JSON.parse(text) as {
              error?: { message?: string; code?: string } | string;
              message?: string;
            };
            if (parsed.error && typeof parsed.error === 'object') {
              if (parsed.error.message) message = parsed.error.message;
              if (parsed.error.code) code = parsed.error.code;
            } else if (typeof parsed.error === 'string' && parsed.error.trim()) {
              message = parsed.error.trim();
            } else if (typeof parsed.message === 'string' && parsed.message.trim()) {
              message = parsed.message.trim();
            }
          } catch {
            message = text.slice(0, 180);
          }
        }
      } catch {
        // Ignore body parse errors
      }
      throw new MisskeyApiError(message, res.status, code);
    }

    if (expectEmpty || res.status === 204 || res.status === 205) {
      return undefined as T;
    }

    return (await res.json()) as T;
  }

  return {
    proxyBaseUrl: base,
    ...(connectionId ? { connectionId } : {}),

    async getMeta(opts?: { readonly signal?: AbortSignal }): Promise<MisskeyInstanceMeta> {
      const raw = await postJson<Record<string, unknown>>(
        '/api/meta',
        { detail: false },
        false,
        opts?.signal,
      );
      const maxLen =
        typeof raw?.maxNoteTextLength === 'number' &&
        Number.isFinite(raw.maxNoteTextLength) &&
        raw.maxNoteTextLength >= 100
          ? Math.trunc(raw.maxNoteTextLength)
          : 3000;
      return {
        name: typeof raw?.name === 'string' ? raw.name : null,
        shortName: typeof raw?.shortName === 'string' ? raw.shortName : null,
        version: typeof raw?.version === 'string' ? raw.version : null,
        uri: typeof raw?.uri === 'string' ? raw.uri : null,
        description: typeof raw?.description === 'string' ? raw.description : null,
        maxNoteTextLength: maxLen,
        iconUrl: typeof raw?.iconUrl === 'string' ? raw.iconUrl : null,
        themeColor: typeof raw?.themeColor === 'string' ? raw.themeColor : null,
        maintainerName: typeof raw?.maintainerName === 'string' ? raw.maintainerName : null,
      };
    },

    getMe(opts?: { readonly signal?: AbortSignal }): Promise<MisskeyMeDetailed> {
      return postJson<MisskeyMeDetailed>('/api/i', {}, false, opts?.signal);
    },

    getHomeTimeline(opts: MisskeyTimelineRequest = {}): Promise<MisskeyNote[]> {
      const payload: Record<string, unknown> = {
        limit: opts.limit ?? 20,
      };
      if (opts.untilId) payload.untilId = opts.untilId;
      if (opts.sinceId) payload.sinceId = opts.sinceId;
      if (opts.withFiles !== undefined) payload.withFiles = opts.withFiles;
      return postJson<MisskeyNote[]>('/api/notes/timeline', payload, false, opts.signal);
    },

    getLocalTimeline(opts: MisskeyTimelineRequest = {}): Promise<MisskeyNote[]> {
      const payload: Record<string, unknown> = {
        limit: opts.limit ?? 20,
      };
      if (opts.untilId) payload.untilId = opts.untilId;
      if (opts.sinceId) payload.sinceId = opts.sinceId;
      if (opts.withFiles !== undefined) payload.withFiles = opts.withFiles;
      return postJson<MisskeyNote[]>('/api/notes/local-timeline', payload, false, opts.signal);
    },

    searchNotes(opts: MisskeySearchNotesRequest): Promise<MisskeyNote[]> {
      const payload: Record<string, unknown> = {
        query: opts.query,
        limit: opts.limit ?? 20,
      };
      if (opts.offset !== undefined) payload.offset = opts.offset;
      if (opts.host) payload.host = opts.host;
      return postJson<MisskeyNote[]>('/api/notes/search', payload, false, opts.signal);
    },

    createNote(input: MisskeyCreateNoteRequest): Promise<MisskeyCreateNoteResponse> {
      const payload: Record<string, unknown> = {
        text: input.text,
        visibility: input.visibility ?? 'public',
      };
      if (input.cw && input.cw.trim()) {
        payload.cw = input.cw.trim();
      }
      if (input.localOnly) {
        payload.localOnly = true;
      }
      if (input.replyId) {
        payload.replyId = input.replyId;
      }
      if (input.renoteId) {
        payload.renoteId = input.renoteId;
      }
      if (
        input.visibility === 'specified' &&
        input.visibleUserIds &&
        input.visibleUserIds.length > 0
      ) {
        payload.visibleUserIds = [...input.visibleUserIds];
      }
      return postJson<MisskeyCreateNoteResponse>(
        '/api/notes/create',
        payload,
        false,
        input.signal,
      );
    },

    async createReaction(noteId: string, reaction: string): Promise<void> {
      await postJson<void>('/api/notes/reactions/create', { noteId, reaction }, true);
    },

    async deleteReaction(noteId: string): Promise<void> {
      await postJson<void>('/api/notes/reactions/delete', { noteId }, true);
    },

    getNotifications(
      opts: {
        readonly limit?: number;
        readonly untilId?: string;
        readonly markAsRead?: boolean;
        readonly signal?: AbortSignal;
      } = {},
    ): Promise<MisskeyNotification[]> {
      const payload: Record<string, unknown> = {
        limit: opts.limit ?? 25,
      };
      if (opts.untilId) payload.untilId = opts.untilId;
      if (opts.markAsRead !== undefined) payload.markAsRead = opts.markAsRead;
      return postJson<MisskeyNotification[]>('/api/i/notifications', payload, false, opts.signal);
    },
  };
}
