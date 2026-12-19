import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createMisskeyClient, resolveSameOriginMediaUrl } from '@/api/misskey-client';
import {
  encodeMisskeyProxyBaseUrl,
  handleMisskeyProxyRequest,
  INTERNAL_MISSKEY_COMPANION_ORIGIN,
  MisskeyConnectionStore,
  MisskeyDraftStore,
  MisskeyServerOriginAllowlist,
  verifyMisskeyServerConnection,
  type MisskeySecretCipher,
} from '../../src-electron/misskey-proxy';
import { startMisskeyWireTestServer } from './misskey-test-server';

describe('Misskey official /api/* REST wire protocol through scoped main-process proxy', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it('verifies /api/meta and /api/i with Bearer token auth and rejects invalid tokens', async () => {
    const server = await startMisskeyWireTestServer({
      instanceName: 'KyotoKey',
      version: '2026.12.1',
      maxNoteTextLength: 2400,
    });
    cleanups.push(() => server.close());

    const verified = await verifyMisskeyServerConnection({
      serverUrl: `${server.origin}/`,
      apiToken: server.apiToken,
    });
    expect(verified.serverOrigin).toBe(server.origin);
    expect(verified.serverUrl).toBe(server.origin);
    expect(verified.instanceName).toBe('KyotoKey');
    expect(verified.serverVersion).toBe('2026.12.1');
    expect(verified.maxNoteTextLength).toBe(2400);
    expect(verified.userId).toBe('user-me-01');
    expect(verified.username).toBe('mina');
    expect(verified.userDisplayName).toBe('Mina Takahashi');

    await expect(
      verifyMisskeyServerConnection({
        serverUrl: server.origin,
        apiToken: 'invalid-bearer-token',
      }),
    ).rejects.toThrow(/Invalid Misskey API token/i);
  });

  it('persists encrypted Bearer token in userData/misskey-companion/ and never exposes token publicly', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'misskey-companion-store-'));
    cleanups.push(() => rm(tempDir, { force: true, recursive: true }));

    const allowlistPath = path.join(tempDir, 'misskey-companion', 'proxy-allowlist.json');
    const connPath = path.join(tempDir, 'misskey-companion', 'connection.json');
    const draftsPath = path.join(tempDir, 'misskey-companion', 'drafts.json');

    const mockCipher: MisskeySecretCipher = {
      isAvailable: () => true,
      encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8').toString('base64'),
      decrypt: (b64) => {
        const decoded = Buffer.from(b64, 'base64').toString('utf8');
        if (!decoded.startsWith('enc:')) throw new Error('corrupt');
        return decoded.slice(4);
      },
    };

    const allowlist = new MisskeyServerOriginAllowlist(allowlistPath);
    const store = new MisskeyConnectionStore(connPath, allowlist, mockCipher);
    await store.save({
      serverUrl: 'http://127.0.0.1:3000/',
      apiToken: 'super-secret-misskey-bearer-token',
      instanceName: 'LocalKey',
      serverVersion: '2026.12.1',
      maxNoteTextLength: 3000,
      userId: 'u1',
      username: 'mina',
      userDisplayName: 'Mina',
    });

    const rawOnDisk = await readFile(connPath, 'utf8');
    expect(rawOnDisk).not.toContain('super-secret-misskey-bearer-token');
    expect(rawOnDisk).toContain('apiTokenEncrypted');

    const pub = store.getPublicProfile();
    expect(pub).not.toBeNull();
    expect(JSON.stringify(pub)).not.toContain('super-secret-misskey-bearer-token');

    // Reload from disk in fresh store instances
    const reloadedAllowlist = new MisskeyServerOriginAllowlist(allowlistPath);
    await reloadedAllowlist.load();
    const reloadedStore = new MisskeyConnectionStore(connPath, reloadedAllowlist, mockCipher);
    await reloadedStore.load();
    expect(reloadedStore.getApiTokenForOrigin('http://127.0.0.1:3000')).toBe(
      'super-secret-misskey-bearer-token',
    );
    expect(reloadedStore.getApiTokenForOrigin('http://127.0.0.1:9999')).toBeNull();
    expect(reloadedAllowlist.isAllowed('http://127.0.0.1:3000')).toBe(true);

    // Verify drafts store persistence
    const drafts = new MisskeyDraftStore(draftsPath);
    const staged = await drafts.add({
      serverOrigin: 'http://127.0.0.1:3000',
      text: 'Hello local draft!',
      cw: 'Preview',
      visibility: 'home',
      source: 'user',
    });
    const reloadedDrafts = new MisskeyDraftStore(draftsPath);
    await reloadedDrafts.load();
    expect(reloadedDrafts.list('http://127.0.0.1:3000')).toHaveLength(1);
    expect(reloadedDrafts.list('http://127.0.0.1:3000')[0].id).toBe(staged.id);

    // Clearing connection removes credentials and empties allowlist
    await reloadedStore.clear();
    expect(reloadedStore.get()).toBeNull();
    expect(reloadedAllowlist.isAllowed('http://127.0.0.1:3000')).toBe(false);
  });

  it('executes full official Misskey /api/* lifecycle (/meta, /i, timelines, search, create, reactions, notifications) with main-process Bearer injection', async () => {
    const server = await startMisskeyWireTestServer();
    cleanups.push(() => server.close());

    const allowlist = new MisskeyServerOriginAllowlist(null, [server.origin]);
    const store = new MisskeyConnectionStore(null, allowlist);
    await store.save({
      serverUrl: server.origin,
      apiToken: server.apiToken,
      instanceName: 'TestKey Social',
      serverVersion: '2026.12.1',
      maxNoteTextLength: server.maxNoteTextLength,
      userId: 'user-me-01',
      username: 'mina',
    });

    const proxyBase = encodeMisskeyProxyBaseUrl(server.origin, INTERNAL_MISSKEY_COMPANION_ORIGIN);

    // Simulated Electron protocol.handle bridge: renderer NEVER sends Authorization!
    let lastProxyResponseHeaders: Headers | null = null;
    const proxiedFetch: typeof fetch = async (input, init) => {
      const req = new Request(input, init);
      expect(req.headers.get('authorization')).toBeNull();
      const response = await handleMisskeyProxyRequest(req, {
        allowlist,
        getApiTokenForOrigin: (origin) => store.getApiTokenForOrigin(origin),
        rendererOrigin: INTERNAL_MISSKEY_COMPANION_ORIGIN,
      });
      lastProxyResponseHeaders = response.headers;
      return response;
    };

    const client = createMisskeyClient(proxyBase, proxiedFetch);

    // 1. POST /api/meta
    const meta = await client.getMeta();
    expect(meta.name).toBe('TestKey Social');
    expect(meta.version).toBe('2026.12.1');
    expect(meta.maxNoteTextLength).toBe(1500);
    expect(lastProxyResponseHeaders?.get('set-cookie')).toBeNull();
    expect(lastProxyResponseHeaders?.get('x-content-type-options')).toBe('nosniff');

    // 2. POST /api/i
    const me = await client.getMe();
    expect(me.id).toBe('user-me-01');
    expect(me.username).toBe('mina');
    expect(me.notesCount).toBe(42);

    // 3. POST /api/notes/timeline & POST /api/notes/local-timeline
    const home = await client.getHomeTimeline({ limit: 10 });
    expect(home).toHaveLength(2);
    expect(home[0].id).toBe('note-home-01');

    const local = await client.getLocalTimeline({ limit: 10 });
    expect(local).toHaveLength(2);
    expect(local[0].id).toBe('note-local-01');

    // 4. POST /api/notes/search
    const searchHits = await client.searchNotes({ query: 'activitypub' });
    expect(searchHits).toHaveLength(1);
    expect(searchHits[0].id).toBe('note-home-01');

    // 5. POST /api/notes/create (with explicit CW & visibility)
    const created = await client.createNote({
      text: 'Publishing a real note via Misskey Companion! #misskey',
      cw: 'Companion test',
      visibility: 'public',
      localOnly: false,
    });
    expect(created.createdNote.text).toContain('Publishing a real note');
    expect(created.createdNote.cw).toBe('Companion test');
    expect(created.createdNote.visibility).toBe('public');

    // Confirm created note appears on live Home & Local timelines
    const updatedHome = await client.getHomeTimeline({ limit: 10 });
    expect(updatedHome[0].id).toBe(created.createdNote.id);

    // 6. POST /api/notes/reactions/create (204 No Content) & delete
    await client.createReaction(created.createdNote.id, '🎉');
    const afterReact = await client.getHomeTimeline({ limit: 5 });
    expect(afterReact[0].reactions['🎉']).toBe(1);
    expect(afterReact[0].myReaction).toBe('🎉');

    await client.deleteReaction(created.createdNote.id);
    const afterUnreact = await client.getHomeTimeline({ limit: 5 });
    expect(afterUnreact[0].reactions['🎉']).toBeUndefined();
    expect(afterUnreact[0].myReaction).toBeNull();

    // 7. POST /api/i/notifications
    const notifications = await client.getNotifications({ limit: 10 });
    expect(notifications).toHaveLength(2);
    expect(notifications[0].type).toBe('reaction');
    expect(notifications[0].reaction).toBe('🎉');

    // 8. Same-origin media URL helper blocks external unconfigured hosts
    expect(
      resolveSameOriginMediaUrl(`${server.origin}/files/avatar.png?v=1`, server.origin, proxyBase),
    ).toBe(`${proxyBase}/files/avatar.png?v=1`);
    expect(
      resolveSameOriginMediaUrl('https://evil.example/avatar.png', server.origin, proxyBase),
    ).toBeNull();

    // Verify all authenticated calls received main-process Authorization: Bearer <token>
    const authedCalls = server.requestLog.filter((entry) => entry.url !== '/api/meta');
    expect(authedCalls.length).toBeGreaterThanOrEqual(10);
    expect(authedCalls.every((entry) => entry.authorization === `Bearer ${server.apiToken}`)).toBe(
      true,
    );
  });
});
