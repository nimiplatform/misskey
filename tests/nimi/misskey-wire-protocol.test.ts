import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createMisskeyClient, resolveSameOriginMediaUrl } from '@/api/misskey-client';
import {
  createEmptyInstanceSessionState,
  restoreStagedDraftToComposer,
} from '@/misskey/session-state';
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

  it('fails closed to session-only memory when safeStorage is unavailable (zero plaintext on disk) and purges legacy plaintext tokens on load/save/clear', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'misskey-safestorage-fallback-'));
    cleanups.push(() => rm(tempDir, { force: true, recursive: true }));

    const allowlistPath = path.join(tempDir, 'proxy-allowlist.json');
    const connPath = path.join(tempDir, 'connection.json');

    const unavailableCipher: MisskeySecretCipher = {
      isAvailable: () => false,
      encrypt: () => {
        throw new Error('safeStorage unavailable');
      },
      decrypt: () => {
        throw new Error('safeStorage unavailable');
      },
    };

    const availableCipher: MisskeySecretCipher = {
      isAvailable: () => true,
      encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8').toString('base64'),
      decrypt: (b64) => {
        const decoded = Buffer.from(b64, 'base64').toString('utf8');
        if (!decoded.startsWith('enc:')) throw new Error('corrupt');
        return decoded.slice(4);
      },
    };

    // 1. safeStorage unavailable -> session-only memory, ZERO plaintext on disk
    const allowlist1 = new MisskeyServerOriginAllowlist(allowlistPath);
    const store1 = new MisskeyConnectionStore(connPath, allowlist1, unavailableCipher);
    const saved = await store1.save({
      serverUrl: 'http://127.0.0.1:3100',
      apiToken: 'session-only-secret-token-xyz',
      instanceName: 'SessionKey',
      userId: 'u-session',
      username: 'mina',
    });
    expect(saved.sessionOnly).toBe(true);
    expect(saved.connectionId).toBeTruthy();
    expect(store1.getApiTokenForOrigin('http://127.0.0.1:3100', saved.connectionId)).toBe(
      'session-only-secret-token-xyz',
    );
    expect(store1.getApiTokenForOrigin('http://127.0.0.1:3100', 'wrong-connection-id')).toBeNull();

    const diskAfterUnavailableSave = await readFile(connPath, 'utf8');
    expect(diskAfterUnavailableSave).not.toContain('session-only-secret-token-xyz');
    expect(diskAfterUnavailableSave).not.toContain('apiToken');
    expect(diskAfterUnavailableSave).not.toContain('apiTokenEncrypted');

    // Reloading session-only file fails closed with session-only-reconnect hint and empty allowlist
    const allowlistReload = new MisskeyServerOriginAllowlist(allowlistPath);
    const storeReload = new MisskeyConnectionStore(connPath, allowlistReload, unavailableCipher);
    const reloaded = await storeReload.load();
    expect(reloaded).toBeNull();
    expect(storeReload.getReconnectHint()?.reason).toBe('session-only-reconnect');
    expect(allowlistReload.list()).toEqual([]);

    // 2. Legacy plaintext file on disk -> load() fails closed AND purges plaintext from disk
    await writeFile(
      connPath,
      JSON.stringify({
        serverUrl: 'http://127.0.0.1:3100',
        apiToken: 'legacy-plaintext-secret-token',
        i: 'legacy-i-secret',
        instanceName: 'LegacyKey',
        username: 'mina',
      }),
      'utf8',
    );
    const allowlistPurge = new MisskeyServerOriginAllowlist(allowlistPath, ['http://127.0.0.1:3100']);
    const storePurge = new MisskeyConnectionStore(connPath, allowlistPurge, availableCipher);
    expect(await storePurge.load()).toBeNull();
    expect(storePurge.getReconnectHint()?.reason).toBe('legacy-plaintext-purged');
    expect(allowlistPurge.list()).toEqual([]);

    const diskAfterPurge = await readFile(connPath, 'utf8');
    expect(diskAfterPurge).not.toContain('legacy-plaintext-secret-token');
    expect(diskAfterPurge).not.toContain('legacy-i-secret');
    expect(diskAfterPurge).not.toContain('"apiToken"');

    // 3. Hybrid file (both encrypted + legacy plaintext) -> decrypts encrypted AND strips legacy plaintext
    await writeFile(
      connPath,
      JSON.stringify({
        serverUrl: 'http://127.0.0.1:3100',
        apiToken: 'stale-legacy-plain',
        apiTokenEncrypted: availableCipher.encrypt('real-encrypted-token'),
        instanceName: 'HybridKey',
        username: 'mina',
      }),
      'utf8',
    );
    const storeHybrid = new MisskeyConnectionStore(connPath, allowlistPurge, availableCipher);
    const loadedHybrid = await storeHybrid.load();
    expect(loadedHybrid?.apiToken).toBe('real-encrypted-token');
    expect(loadedHybrid?.sessionOnly).toBe(false);
    const diskAfterHybrid = await readFile(connPath, 'utf8');
    expect(diskAfterHybrid).not.toContain('stale-legacy-plain');
    expect(diskAfterHybrid).not.toContain('"apiToken"');
    expect(diskAfterHybrid).toContain('apiTokenEncrypted');

    // 4. save() over legacy plaintext when safeStorage unavailable purges legacy plaintext
    await writeFile(
      connPath,
      JSON.stringify({
        serverUrl: 'http://127.0.0.1:3100',
        apiToken: 'legacy-before-save',
      }),
      'utf8',
    );
    const storeOverwrite = new MisskeyConnectionStore(connPath, allowlistPurge, unavailableCipher);
    await storeOverwrite.save({
      serverUrl: 'http://127.0.0.1:3100',
      apiToken: 'fresh-session-only-secret',
      username: 'mina',
    });
    const diskAfterOverwrite = await readFile(connPath, 'utf8');
    expect(diskAfterOverwrite).not.toContain('legacy-before-save');
    expect(diskAfterOverwrite).not.toContain('fresh-session-only-secret');

    // 5. clear() removes file & empties allowlist
    await storeOverwrite.clear();
    expect(storeOverwrite.get()).toBeNull();
    expect(allowlistPurge.list()).toEqual([]);
    await expect(readFile(connPath, 'utf8')).rejects.toThrow();

    // 6. Corrupt JSON containing legacy plaintext token is removed on load()
    await writeFile(connPath, '{"apiToken":"corrupt-leaked-secret", broken json', 'utf8');
    expect(await storePurge.load()).toBeNull();
    await expect(readFile(connPath, 'utf8')).rejects.toThrow();
  });

  it('serializes concurrent same-ms atomic writes across connection, allowlist, and draft stores without temp-file collisions', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'misskey-concurrent-writes-'));
    cleanups.push(() => rm(tempDir, { force: true, recursive: true }));

    const allowlistPath = path.join(tempDir, 'proxy-allowlist.json');
    const connPath = path.join(tempDir, 'connection.json');
    const draftsPath = path.join(tempDir, 'drafts.json');

    const cipher: MisskeySecretCipher = {
      isAvailable: () => true,
      encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8').toString('base64'),
      decrypt: (b64) => Buffer.from(b64, 'base64').toString('utf8').slice(4),
    };

    const allowlist = new MisskeyServerOriginAllowlist(allowlistPath);
    const store = new MisskeyConnectionStore(connPath, allowlist, cipher);
    const drafts = new MisskeyDraftStore(draftsPath);

    await Promise.all([
      ...Array.from({ length: 20 }, (_, i) =>
        store.save({
          serverUrl: `http://127.0.0.1:${3200 + i}`,
          apiToken: `token-concurrent-${i}`,
          instanceName: `Instance-${i}`,
          userId: `u-${i}`,
          username: `user${i}`,
        }),
      ),
      ...Array.from({ length: 25 }, (_, i) =>
        drafts.add({
          serverOrigin: 'http://127.0.0.1:3219',
          userId: 'u-19',
          text: `Concurrent draft #${i}`,
          visibility: 'home',
          source: 'user',
        }),
      ),
    ]);

    const files = await readdir(tempDir);
    expect(files.some((f) => f.includes('.tmp-'))).toBe(false);

    const parsedConn = JSON.parse(await readFile(connPath, 'utf8')) as Record<string, unknown>;
    expect(typeof parsedConn.apiTokenEncrypted).toBe('string');
    expect('apiToken' in parsedConn).toBe(false);

    const parsedAllowlist = JSON.parse(await readFile(allowlistPath, 'utf8')) as {
      origins: string[];
    };
    expect(parsedAllowlist.origins).toHaveLength(1);

    const reloadedDrafts = new MisskeyDraftStore(draftsPath);
    await reloadedDrafts.load();
    expect(reloadedDrafts.list('http://127.0.0.1:3219', 'u-19')).toHaveLength(25);
  });

  it('isolates timelines, allowlist, connectionId, and staged drafts across instance and identity switches without auto-publishing', async () => {
    const serverA = await startMisskeyWireTestServer({
      apiToken: 'token-instance-a',
      instanceName: 'Instance Alpha',
      maxNoteTextLength: 1000,
    });
    const serverB = await startMisskeyWireTestServer({
      apiToken: 'token-instance-b',
      instanceName: 'Instance Beta',
      maxNoteTextLength: 500,
    });
    cleanups.push(() => serverA.close());
    cleanups.push(() => serverB.close());

    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'misskey-switch-isolation-'));
    cleanups.push(() => rm(tempDir, { force: true, recursive: true }));

    const allowlist = new MisskeyServerOriginAllowlist(path.join(tempDir, 'proxy-allowlist.json'));
    const cipher: MisskeySecretCipher = {
      isAvailable: () => true,
      encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8').toString('base64'),
      decrypt: (b64) => Buffer.from(b64, 'base64').toString('utf8').slice(4),
    };
    const store = new MisskeyConnectionStore(
      path.join(tempDir, 'connection.json'),
      allowlist,
      cipher,
    );
    const draftStore = new MisskeyDraftStore(path.join(tempDir, 'drafts.json'));

    // Connect as Alice on Instance A
    const connAliceA = await store.save({
      serverUrl: serverA.origin,
      apiToken: serverA.apiToken,
      instanceName: 'Instance Alpha',
      maxNoteTextLength: 1000,
      userId: 'user-alice',
      username: 'alice',
    });

    const proxyFetch: typeof fetch = (input, init) =>
      handleMisskeyProxyRequest(new Request(input, init), {
        allowlist,
        getActiveConnectionId: () => store.getActiveConnectionId(),
        getActiveServerBasePath: (origin) => store.getBasePathnameForOrigin(origin),
        getApiTokenForOrigin: (origin, connectionId) =>
          store.getApiTokenForOrigin(origin, connectionId),
        rendererOrigin: INTERNAL_MISSKEY_COMPANION_ORIGIN,
      });

    const clientAliceA = createMisskeyClient(
      encodeMisskeyProxyBaseUrl(serverA.origin, INTERNAL_MISSKEY_COMPANION_ORIGIN),
      { fetchImpl: proxyFetch, connectionId: connAliceA.connectionId },
    );

    // Read Home & Local timelines on Instance A
    const homeNotesA = await clientAliceA.getHomeTimeline({ limit: 10 });
    expect(homeNotesA).toHaveLength(2);
    const localNotesA = await clientAliceA.getLocalTimeline({ limit: 10 });
    expect(localNotesA).toHaveLength(2);

    // Stage and restore a local draft for Alice on Instance A — ZERO /api/notes/create calls!
    const aliceDraft = await draftStore.add({
      serverOrigin: serverA.origin,
      userId: 'user-alice',
      text: 'Private draft for Alice on Instance Alpha',
      cw: 'Work in progress',
      visibility: 'home',
      localOnly: true,
      replyId: 'note-home-01',
      source: 'user',
    });
    const restoredComposer = restoreStagedDraftToComposer(aliceDraft);
    expect(restoredComposer.text).toBe('Private draft for Alice on Instance Alpha');
    expect(restoredComposer.cw).toBe('Work in progress');
    expect(restoredComposer.cwEnabled).toBe(true);
    expect(restoredComposer.visibility).toBe('home');
    expect(restoredComposer.localOnly).toBe(true);
    expect(restoredComposer.replyId).toBe('note-home-01');
    expect(restoredComposer.fromCopilot).toBe(false);
    expect(serverA.requestLog.filter((r) => r.url === '/api/notes/create')).toHaveLength(0);

    // Switch identity on the SAME Instance A (Alice -> Bob)
    const connBobA = await store.save({
      serverUrl: serverA.origin,
      apiToken: serverA.apiToken,
      instanceName: 'Instance Alpha',
      maxNoteTextLength: 1000,
      userId: 'user-bob',
      username: 'bob',
    });
    expect(connBobA.connectionId).not.toBe(connAliceA.connectionId);

    // Stale client from Alice's connectionId MUST fail with 409 Conflict
    await expect(clientAliceA.getHomeTimeline({ limit: 5 })).rejects.toThrow(/409|changed/i);

    // Bob MUST NOT see or be able to delete Alice's staged drafts on Instance A
    expect(draftStore.list(serverA.origin, 'user-bob')).toEqual([]);
    expect(
      await draftStore.remove(aliceDraft.id, { serverOrigin: serverA.origin, userId: 'user-bob' }),
    ).toBe(false);
    expect(draftStore.list(serverA.origin, 'user-alice')).toHaveLength(1);

    // Switch to Instance B -> Instance A origin is removed from allowlist, Instance B is allowed
    const connBobB = await store.save({
      serverUrl: serverB.origin,
      apiToken: serverB.apiToken,
      instanceName: 'Instance Beta',
      maxNoteTextLength: 500,
      userId: 'user-bob',
      username: 'bob',
    });
    expect(allowlist.isAllowed(serverA.origin)).toBe(false);
    expect(allowlist.isAllowed(serverB.origin)).toBe(true);

    // Requests to old Instance A origin are blocked (403) even with the new connectionId
    const staleOriginClient = createMisskeyClient(
      encodeMisskeyProxyBaseUrl(serverA.origin, INTERNAL_MISSKEY_COMPANION_ORIGIN),
      { fetchImpl: proxyFetch, connectionId: connBobB.connectionId },
    );
    const serverARequestsBefore = serverA.requestLog.length;
    await expect(staleOriginClient.getHomeTimeline({ limit: 5 })).rejects.toThrow(
      /403|not authorized/i,
    );
    expect(serverA.requestLog.length).toBe(serverARequestsBefore);

    // Active Instance B works cleanly and drafts on Instance B are isolated from Instance A
    const clientBobB = createMisskeyClient(
      encodeMisskeyProxyBaseUrl(serverB.origin, INTERNAL_MISSKEY_COMPANION_ORIGIN),
      { fetchImpl: proxyFetch, connectionId: connBobB.connectionId },
    );
    const homeNotesB = await clientBobB.getHomeTimeline({ limit: 5 });
    expect(homeNotesB).toHaveLength(2);
    expect(draftStore.list(serverB.origin, 'user-bob')).toEqual([]);

    // Renderer state reset on switch/disconnect clears all timelines, notifications, drafts, composer & copilot focus
    const clearedView = createEmptyInstanceSessionState();
    expect(clearedView.homeNotes).toEqual([]);
    expect(clearedView.localNotes).toEqual([]);
    expect(clearedView.searchNotes).toEqual([]);
    expect(clearedView.notifications).toEqual([]);
    expect(clearedView.stagedDrafts).toEqual([]);
    expect(clearedView.composer.text).toBe('');
    expect(clearedView.composer.replyToNote).toBeNull();
    expect(clearedView.composer.replyId).toBeNull();
    expect(clearedView.copilotOpen).toBe(false);
    expect(clearedView.copilotFocusedNote).toBeNull();

    // Confirm ZERO auto-publishes ever occurred on either server
    expect(serverA.requestLog.filter((r) => r.url === '/api/notes/create')).toHaveLength(0);
    expect(serverB.requestLog.filter((r) => r.url === '/api/notes/create')).toHaveLength(0);
  });

  it('prevents save/clear race resurrection across FIFO-serialized concurrent save, clear, load, and syncOrigins calls', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'misskey-save-clear-race-'));
    cleanups.push(() => rm(tempDir, { force: true, recursive: true }));

    const allowlistPath = path.join(tempDir, 'proxy-allowlist.json');
    const connPath = path.join(tempDir, 'connection.json');

    const cipher: MisskeySecretCipher = {
      isAvailable: () => true,
      encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8').toString('base64'),
      decrypt: (b64) => Buffer.from(b64, 'base64').toString('utf8').slice(4),
    };

    const allowlist = new MisskeyServerOriginAllowlist(allowlistPath);
    const store = new MisskeyConnectionStore(connPath, allowlist, cipher);

    // 1. Burst of concurrent saves ending in clear(): clear MUST win with ZERO resurrection on disk or in memory.
    const burstEndingInClear = [
      ...Array.from({ length: 12 }, (_, i) =>
        store.save({
          serverUrl: `http://127.0.0.1:${3300 + i}`,
          apiToken: `race-token-${i}`,
          instanceName: `Race-${i}`,
          userId: `u-${i}`,
          username: `race${i}`,
        }),
      ),
      store.clear(),
    ];
    await Promise.all(burstEndingInClear);

    expect(store.get()).toBeNull();
    expect(allowlist.list()).toEqual([]);
    await expect(readFile(connPath, 'utf8')).rejects.toThrow();

    // Verify a fresh reload after the race sees cleared state too (no disk resurrection)
    const reloadedAllowlist1 = new MisskeyServerOriginAllowlist(allowlistPath);
    await reloadedAllowlist1.load();
    const reloadedStore1 = new MisskeyConnectionStore(connPath, reloadedAllowlist1, cipher);
    expect(await reloadedStore1.load()).toBeNull();
    expect(reloadedAllowlist1.list()).toEqual([]);

    // 2. Interleaved clear -> save -> clear -> save -> load + concurrent syncOrigins: final save MUST win cleanly
    const finalOrigin = 'http://127.0.0.1:3499';
    await Promise.all([
      store.save({
        serverUrl: 'http://127.0.0.1:3401',
        apiToken: 'stale-token-1',
        username: 'stale1',
      }),
      store.clear(),
      store.load(),
      store.save({
        serverUrl: 'http://127.0.0.1:3402',
        apiToken: 'stale-token-2',
        username: 'stale2',
      }),
      store.clear(),
      store.save({
        serverUrl: finalOrigin,
        apiToken: 'final-winning-token',
        instanceName: 'FinalKey',
        userId: 'u-final',
        username: 'final',
      }),
    ]);

    expect(store.get()?.serverOrigin).toBe(finalOrigin);
    expect(store.getApiTokenForOrigin(finalOrigin)).toBe('final-winning-token');
    expect(allowlist.list()).toEqual([finalOrigin]);

    const files = await readdir(tempDir);
    expect(files.some((f) => f.includes('.tmp-'))).toBe(false);

    // Also test concurrent allowlist.syncOrigins + load + clear without EPERM or temp-file leaks
    await Promise.all([
      ...Array.from({ length: 10 }, (_, i) =>
        allowlist.syncOrigins([`http://127.0.0.1:${3500 + i}`]),
      ),
      allowlist.syncOrigins([finalOrigin]),
    ]);
    expect(allowlist.list()).toEqual([finalOrigin]);
    const filesAfterSync = await readdir(tempDir);
    expect(filesAfterSync.some((f) => f.includes('.tmp-'))).toBe(false);
  });

  it('persists staged draft across app reopen and restores it into composer while reading connected timeline with zero auto-publish', async () => {
    const server = await startMisskeyWireTestServer({
      apiToken: 'reopen-test-token',
      instanceName: 'ReopenKey',
      maxNoteTextLength: 1200,
    });
    cleanups.push(() => server.close());

    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'misskey-reopen-draft-'));
    cleanups.push(() => rm(tempDir, { force: true, recursive: true }));

    const allowlistPath = path.join(tempDir, 'proxy-allowlist.json');
    const connPath = path.join(tempDir, 'connection.json');
    const draftsPath = path.join(tempDir, 'drafts.json');

    const cipher: MisskeySecretCipher = {
      isAvailable: () => true,
      encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8').toString('base64'),
      decrypt: (b64) => Buffer.from(b64, 'base64').toString('utf8').slice(4),
    };

    // Session 1: connect, read timeline, save draft locally (no publish)
    const allowlist1 = new MisskeyServerOriginAllowlist(allowlistPath);
    const store1 = new MisskeyConnectionStore(connPath, allowlist1, cipher);
    const draftStore1 = new MisskeyDraftStore(draftsPath);

    const verified = await verifyMisskeyServerConnection({
      serverUrl: server.origin,
      apiToken: server.apiToken,
    });
    const savedConn = await store1.save({
      serverUrl: verified.serverUrl,
      apiToken: server.apiToken,
      instanceName: verified.instanceName,
      serverVersion: verified.serverVersion,
      maxNoteTextLength: verified.maxNoteTextLength,
      userId: verified.userId,
      username: verified.username,
      userDisplayName: verified.userDisplayName,
    });

    const staged = await draftStore1.add({
      serverOrigin: savedConn.serverOrigin,
      userId: savedConn.userId,
      text: 'Remember to review this note after reopening Misskey Companion! #misskey',
      cw: 'Release prep',
      visibility: 'home',
      localOnly: true,
      replyId: 'note-home-01',
      source: 'user',
    });
    expect(staged.id).toMatch(/^draft_/);

    // Session 2 (simulated desktop app reopen): brand-new store instances reload from disk
    const allowlist2 = new MisskeyServerOriginAllowlist(allowlistPath);
    await allowlist2.load();
    const store2 = new MisskeyConnectionStore(connPath, allowlist2, cipher);
    const restoredConn = await store2.load();
    expect(restoredConn).not.toBeNull();
    expect(restoredConn?.serverOrigin).toBe(server.origin);
    expect(restoredConn?.userId).toBe('user-me-01');
    expect(restoredConn?.sessionOnly).toBe(false);

    const draftStore2 = new MisskeyDraftStore(draftsPath);
    await draftStore2.load();
    const restoredDrafts = draftStore2.list(restoredConn!.serverOrigin, restoredConn!.userId);
    expect(restoredDrafts).toHaveLength(1);
    expect(restoredDrafts[0].id).toBe(staged.id);

    const composerState = restoreStagedDraftToComposer(restoredDrafts[0]);
    expect(composerState.text).toBe(
      'Remember to review this note after reopening Misskey Companion! #misskey',
    );
    expect(composerState.cw).toBe('Release prep');
    expect(composerState.cwEnabled).toBe(true);
    expect(composerState.visibility).toBe('home');
    expect(composerState.localOnly).toBe(true);
    expect(composerState.replyId).toBe('note-home-01');

    // Read timeline on the reopened connection through scoped proxy
    const proxyFetch: typeof fetch = (input, init) =>
      handleMisskeyProxyRequest(new Request(input, init), {
        allowlist: allowlist2,
        getActiveConnectionId: () => store2.getActiveConnectionId(),
        getActiveServerBasePath: (origin) => store2.getBasePathnameForOrigin(origin),
        getApiTokenForOrigin: (origin, connectionId) =>
          store2.getApiTokenForOrigin(origin, connectionId),
        rendererOrigin: INTERNAL_MISSKEY_COMPANION_ORIGIN,
      });

    const client2 = createMisskeyClient(
      encodeMisskeyProxyBaseUrl(restoredConn!.serverUrl, INTERNAL_MISSKEY_COMPANION_ORIGIN),
      { fetchImpl: proxyFetch, connectionId: restoredConn!.connectionId },
    );
    const reopenedTimeline = await client2.getHomeTimeline({ limit: 10 });
    expect(reopenedTimeline).toHaveLength(2);
    expect(reopenedTimeline[0].id).toBe('note-home-01');

    // Confirm ZERO auto-publishes ever hit /api/notes/create across both sessions
    expect(server.requestLog.filter((r) => r.url === '/api/notes/create')).toHaveLength(0);
  });
});
