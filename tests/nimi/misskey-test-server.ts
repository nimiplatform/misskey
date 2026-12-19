import http from 'node:http';
import type {
  MisskeyMeDetailed,
  MisskeyNote,
  MisskeyNoteVisibility,
  MisskeyNotification,
} from '@/api/misskey-client';

export interface MisskeyWireRequestLog {
  readonly method: string;
  readonly url: string;
  readonly authorization: string | undefined;
  readonly body: unknown;
}

export interface MisskeyWireTestServer {
  readonly origin: string;
  readonly apiToken: string;
  readonly maxNoteTextLength: number;
  readonly requestLog: MisskeyWireRequestLog[];
  readonly close: () => Promise<void>;
}

const VALID_VISIBILITIES = new Set<MisskeyNoteVisibility>([
  'public',
  'home',
  'followers',
  'specified',
]);

export async function startMisskeyWireTestServer(options?: {
  readonly apiToken?: string;
  readonly maxNoteTextLength?: number;
  readonly instanceName?: string;
  readonly version?: string;
}): Promise<MisskeyWireTestServer> {
  const apiToken = options?.apiToken ?? 'mk-test-bearer-token-987654';
  const maxNoteTextLength = options?.maxNoteTextLength ?? 1500;
  const instanceName = options?.instanceName ?? 'TestKey Social';
  const version = options?.version ?? '2026.12.1';
  const requestLog: MisskeyWireRequestLog[] = [];

  const meUser: MisskeyMeDetailed = {
    id: 'user-me-01',
    name: 'Mina Takahashi',
    username: 'mina',
    host: null,
    avatarUrl: null,
    description: 'Testing real Misskey REST wire protocol',
    notesCount: 42,
    followersCount: 128,
    followingCount: 95,
  };

  const localUser = {
    id: 'user-ken-02',
    name: 'Kenji Sato',
    username: 'kenji',
    host: null,
    avatarUrl: null,
  };

  const remoteUser = {
    id: 'user-sara-03',
    name: 'Sara Lind',
    username: 'sara',
    host: 'sharkey.example.org',
    avatarUrl: 'https://sharkey.example.org/files/avatar.png',
  };

  const homeTimeline: MisskeyNote[] = [
    {
      id: 'note-home-01',
      createdAt: '2026-12-19T14:20:00.000Z',
      userId: remoteUser.id,
      user: remoteUser,
      text: 'Federation check with **MFM** and #ActivityPub across Sharkey and Misskey!',
      cw: null,
      visibility: 'public',
      localOnly: false,
      renoteCount: 3,
      repliesCount: 1,
      reactions: { '⭐': 4, '🎉': 2 },
      myReaction: null,
      tags: ['activitypub'],
      uri: 'https://sharkey.example.org/notes/note-home-01',
      url: 'https://sharkey.example.org/notes/note-home-01',
    },
    {
      id: 'note-home-02',
      createdAt: '2026-12-19T13:05:00.000Z',
      userId: localUser.id,
      user: localUser,
      text: 'Upgraded our self-hosted node to 2026.12 — PostgreSQL latency dropped nicely #misskey #selfhosted',
      cw: 'Server maintenance log',
      visibility: 'home',
      localOnly: true,
      renoteCount: 1,
      repliesCount: 0,
      reactions: { '🔥': 3 },
      myReaction: null,
      tags: ['misskey', 'selfhosted'],
    },
  ];

  const localTimeline: MisskeyNote[] = [
    {
      id: 'note-local-01',
      createdAt: '2026-12-19T15:00:00.000Z',
      userId: localUser.id,
      user: localUser,
      text: 'Good evening local timeline! Any #rust or #fediverse weekend hacks?',
      cw: null,
      visibility: 'public',
      localOnly: false,
      renoteCount: 0,
      repliesCount: 2,
      reactions: { '👋': 5 },
      myReaction: null,
      tags: ['rust', 'fediverse'],
    },
    homeTimeline[1],
  ];

  const notifications: MisskeyNotification[] = [
    {
      id: 'notif-01',
      createdAt: '2026-12-19T15:10:00.000Z',
      type: 'reaction',
      isRead: false,
      userId: remoteUser.id,
      user: remoteUser,
      reaction: '🎉',
      note: homeTimeline[0],
    },
    {
      id: 'notif-02',
      createdAt: '2026-12-19T14:55:00.000Z',
      type: 'mention',
      isRead: false,
      userId: localUser.id,
      user: localUser,
      note: localTimeline[0],
    },
  ];

  let createdCounter = 1;

  function findAllNotes(): MisskeyNote[] {
    const map = new Map<string, MisskeyNote>();
    for (const note of [...homeTimeline, ...localTimeline]) {
      map.set(note.id, note);
    }
    return [...map.values()];
  }

  function mutateNote(noteId: string, updater: (note: MisskeyNote) => MisskeyNote): boolean {
    let found = false;
    for (let i = 0; i < homeTimeline.length; i += 1) {
      if (homeTimeline[i].id === noteId) {
        homeTimeline[i] = updater(homeTimeline[i]);
        found = true;
      }
    }
    for (let i = 0; i < localTimeline.length; i += 1) {
      if (localTimeline[i].id === noteId) {
        localTimeline[i] = updater(localTimeline[i]);
        found = true;
      }
    }
    return found;
  }

  function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
    return new Promise((resolve) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        if (!raw) {
          resolve({});
          return;
        }
        try {
          const parsed = JSON.parse(raw);
          resolve(parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {});
        } catch {
          resolve({});
        }
      });
    });
  }

  const server = http.createServer(async (req, res) => {
    const urlPath = (req.url || '/').split('?')[0];
    const method = (req.method || 'GET').toUpperCase();
    const authHeader = req.headers.authorization;
    const body = method === 'POST' ? await readJsonBody(req) : {};

    requestLog.push({
      method,
      url: urlPath,
      authorization: authHeader,
      body,
    });

    const sendJson = (status: number, payload: unknown, extraHeaders?: Record<string, string>) => {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Set-Cookie': 'mk_session=must-be-stripped-by-proxy; HttpOnly',
        ...extraHeaders,
      });
      res.end(JSON.stringify(payload));
    };

    // Unauthenticated endpoint: POST /api/meta
    if (method === 'POST' && urlPath === '/api/meta') {
      const addr = server.address() as { port: number };
      sendJson(200, {
        name: instanceName,
        shortName: 'TestKey',
        version,
        uri: `http://127.0.0.1:${addr.port}`,
        description: 'Loopback Misskey wire-protocol test instance',
        maxNoteTextLength,
        themeColor: '#86b300',
      });
      return;
    }

    // All remaining /api/* endpoints require Authorization: Bearer <apiToken>
    if (authHeader !== `Bearer ${apiToken}`) {
      sendJson(401, {
        error: {
          message: 'Authentication failed. Please ensure your Bearer token is valid.',
          code: 'AUTHENTICATION_FAILED',
          id: 'err-auth-401',
        },
      });
      return;
    }

    if (method === 'POST' && urlPath === '/api/i') {
      sendJson(200, meUser);
      return;
    }

    if (method === 'POST' && urlPath === '/api/notes/timeline') {
      const limit = typeof body.limit === 'number' ? Math.max(1, Math.min(100, body.limit)) : 20;
      sendJson(200, homeTimeline.slice(0, limit));
      return;
    }

    if (method === 'POST' && urlPath === '/api/notes/local-timeline') {
      const limit = typeof body.limit === 'number' ? Math.max(1, Math.min(100, body.limit)) : 20;
      sendJson(200, localTimeline.slice(0, limit));
      return;
    }

    if (method === 'POST' && urlPath === '/api/notes/search') {
      const query = typeof body.query === 'string' ? body.query.trim().toLowerCase() : '';
      const limit = typeof body.limit === 'number' ? Math.max(1, Math.min(100, body.limit)) : 20;
      const offset = typeof body.offset === 'number' ? Math.max(0, body.offset) : 0;
      const hostFilter = typeof body.host === 'string' ? body.host.trim().toLowerCase() : null;
      const matches = findAllNotes().filter((note) => {
        if (hostFilter && (note.user.host ?? '').toLowerCase() !== hostFilter) {
          return false;
        }
        const hay = `${note.text ?? ''} ${note.cw ?? ''} ${(note.tags ?? []).join(' ')}`.toLowerCase();
        return hay.includes(query);
      });
      sendJson(200, matches.slice(offset, offset + limit));
      return;
    }

    if (method === 'POST' && urlPath === '/api/notes/create') {
      const text = typeof body.text === 'string' ? body.text : '';
      if (!text.trim()) {
        sendJson(400, { error: { message: 'Note text is required.', code: 'EMPTY_NOTE' } });
        return;
      }
      if (text.length > maxNoteTextLength) {
        sendJson(400, {
          error: {
            message: `Note exceeds maxNoteTextLength (${maxNoteTextLength}).`,
            code: 'TEXT_TOO_LONG',
          },
        });
        return;
      }
      const visibility =
        typeof body.visibility === 'string' &&
        VALID_VISIBILITIES.has(body.visibility as MisskeyNoteVisibility)
          ? (body.visibility as MisskeyNoteVisibility)
          : 'public';
      const cw = typeof body.cw === 'string' && body.cw.trim() ? body.cw.trim() : null;
      const createdNote: MisskeyNote = {
        id: `note-created-${createdCounter++}`,
        createdAt: new Date().toISOString(),
        userId: meUser.id,
        user: {
          id: meUser.id,
          name: meUser.name,
          username: meUser.username,
          host: meUser.host,
          avatarUrl: meUser.avatarUrl,
        },
        text,
        cw,
        visibility,
        localOnly: Boolean(body.localOnly),
        replyId: typeof body.replyId === 'string' ? body.replyId : null,
        renoteCount: 0,
        repliesCount: 0,
        reactions: {},
        myReaction: null,
        tags: [],
      };
      homeTimeline.unshift(createdNote);
      if (visibility === 'public') {
        localTimeline.unshift(createdNote);
      }
      sendJson(200, { createdNote });
      return;
    }

    if (method === 'POST' && urlPath === '/api/notes/reactions/create') {
      const noteId = typeof body.noteId === 'string' ? body.noteId : '';
      const reaction = typeof body.reaction === 'string' ? body.reaction.trim() : '';
      if (!noteId || !reaction) {
        sendJson(400, { error: { message: 'noteId and reaction required', code: 'INVALID_PARAM' } });
        return;
      }
      const ok = mutateNote(noteId, (note) => {
        const nextReactions: Record<string, number> = { ...note.reactions };
        nextReactions[reaction] = (nextReactions[reaction] ?? 0) + 1;
        return { ...note, reactions: nextReactions, myReaction: reaction };
      });
      if (!ok) {
        sendJson(404, { error: { message: 'No such note', code: 'NO_SUCH_NOTE' } });
        return;
      }
      res.writeHead(204, {
        'Set-Cookie': 'mk_session=must-be-stripped-by-proxy; HttpOnly',
      });
      res.end();
      return;
    }

    if (method === 'POST' && urlPath === '/api/notes/reactions/delete') {
      const noteId = typeof body.noteId === 'string' ? body.noteId : '';
      const ok = mutateNote(noteId, (note) => {
        const nextReactions: Record<string, number> = { ...note.reactions };
        if (note.myReaction && nextReactions[note.myReaction]) {
          nextReactions[note.myReaction] = Math.max(0, nextReactions[note.myReaction] - 1);
          if (nextReactions[note.myReaction] === 0) {
            delete nextReactions[note.myReaction];
          }
        }
        return { ...note, reactions: nextReactions, myReaction: null };
      });
      if (!ok) {
        sendJson(404, { error: { message: 'No such note', code: 'NO_SUCH_NOTE' } });
        return;
      }
      res.writeHead(204);
      res.end();
      return;
    }

    if (method === 'POST' && urlPath === '/api/i/notifications') {
      const limit = typeof body.limit === 'number' ? Math.max(1, Math.min(100, body.limit)) : 25;
      sendJson(200, notifications.slice(0, limit));
      return;
    }

    sendJson(404, { error: { message: `Unknown endpoint: ${urlPath}`, code: 'NO_SUCH_ENDPOINT' } });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as { port: number };
  const origin = `http://127.0.0.1:${port}`;

  return {
    origin,
    apiToken,
    maxNoteTextLength,
    requestLog,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
