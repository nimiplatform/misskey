import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { NimiIntegrationProviderCall } from '@nimiplatform/sdk/app';
import { afterEach, describe, expect, it } from 'vitest';
import {
  FEDIVERSE_CREATE_DRAFT_OP,
  FEDIVERSE_LIST_TIMELINE_OP,
  FEDIVERSE_SEARCH_NOTES_OP,
  MISSKEY_FEDIVERSE_INTEGRATION_ID,
  MisskeyFediverseCompanion,
  type MisskeyFediverseIntegrationClient,
} from '../../src-electron/misskey-fediverse-companion';
import {
  MisskeyConnectionStore,
  MisskeyDraftStore,
  MisskeyServerOriginAllowlist,
} from '../../src-electron/misskey-proxy';
import { startMisskeyWireTestServer } from './misskey-test-server';

function createMockIntegrationClient(
  callsToDeliver: readonly NimiIntegrationProviderCall[],
): {
  readonly client: MisskeyFediverseIntegrationClient;
  readonly registered: Array<{ integrationId: string; operationNames: string[] }>;
  readonly completions: Array<{ callId: string; resultJson: string; errorCode: string }>;
  readonly unregistered: string[];
} {
  const registered: Array<{ integrationId: string; operationNames: string[] }> = [];
  const completions: Array<{ callId: string; resultJson: string; errorCode: string }> = [];
  const unregistered: string[] = [];
  let delivered = false;

  const client: MisskeyFediverseIntegrationClient = {
    async registerProvider(input) {
      registered.push({
        integrationId: input.integrationId,
        operationNames: input.operations.map((op) => op.name),
      });
      return { targetRef: 'target-misskey-1' };
    },
    async pollProvider() {
      if (!delivered) {
        delivered = true;
        return { calls: [...callsToDeliver], canceledCallIds: [] };
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
      return { calls: [], canceledCallIds: [] };
    },
    async completeProvider(input) {
      completions.push({
        callId: input.callId,
        resultJson: input.resultJson ?? '',
        errorCode: input.errorCode ?? '',
      });
    },
    async unregisterProvider(input) {
      unregistered.push(input.targetRef);
    },
  };

  return { client, registered, completions, unregistered };
}

describe('Misskey cross-app integration provider (io.github.nimiplatform.misskey.fediverse.v1)', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it('serves live fediverse.list_timeline, fediverse.search_notes, and stages local fediverse.create_draft without auto-publishing or leaking tokens', async () => {
    const server = await startMisskeyWireTestServer({ maxNoteTextLength: 500 });
    cleanups.push(() => server.close());

    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'misskey-integration-drafts-'));
    cleanups.push(() => rm(tempDir, { force: true, recursive: true }));

    const allowlist = new MisskeyServerOriginAllowlist(null, [server.origin]);
    const store = new MisskeyConnectionStore(null, allowlist);
    const draftStore = new MisskeyDraftStore(path.join(tempDir, 'drafts.json'));

    await store.save({
      serverUrl: server.origin,
      apiToken: server.apiToken,
      instanceName: 'TestKey Social',
      maxNoteTextLength: 500,
    });

    const mock = createMockIntegrationClient([]);
    const companion = new MisskeyFediverseCompanion(mock.client, store, allowlist, draftStore);
    const controller = new AbortController();

    // 1. Home timeline
    const homeRes = await companion.executeOperation(
      FEDIVERSE_LIST_TIMELINE_OP,
      JSON.stringify({ timeline: 'home', limit: 10 }),
      controller.signal,
    );
    expect(homeRes.timeline).toBe('home');
    expect(homeRes.count).toBe(2);
    expect(JSON.stringify(homeRes)).not.toContain(server.apiToken);

    // 2. Local timeline
    const localRes = await companion.executeOperation(
      FEDIVERSE_LIST_TIMELINE_OP,
      JSON.stringify({ timeline: 'local', limit: 5 }),
      controller.signal,
    );
    expect(localRes.timeline).toBe('local');
    expect(localRes.count).toBe(2);

    // 3. Search notes
    const searchRes = await companion.executeOperation(
      FEDIVERSE_SEARCH_NOTES_OP,
      JSON.stringify({ query: 'ActivityPub', limit: 10 }),
      controller.signal,
    );
    expect(searchRes.count).toBe(1);
    expect(JSON.stringify(searchRes)).toContain('note-home-01');
    expect(JSON.stringify(searchRes)).not.toContain(server.apiToken);

    // 4. Create local draft (must NOT call /api/notes/create on remote server!)
    const draftRes = await companion.executeOperation(
      FEDIVERSE_CREATE_DRAFT_OP,
      JSON.stringify({
        text: 'Cross-app staged draft for explicit user review #misskey',
        cw: 'Draft note',
        visibility: 'home',
      }),
      controller.signal,
    );
    expect(draftRes.staged).toBe(true);
    expect(draftRes.published).toBe(false);
    expect(draftStore.list(server.origin)).toHaveLength(1);
    expect(draftStore.list(server.origin)[0].source).toBe('integration');

    // Confirm zero auto-publishes hit /api/notes/create!
    expect(server.requestLog.filter((r) => r.url === '/api/notes/create')).toHaveLength(0);

    // 5. Enforce instance maxNoteTextLength on draft creation
    await expect(
      companion.executeOperation(
        FEDIVERSE_CREATE_DRAFT_OP,
        JSON.stringify({ text: 'x'.repeat(501) }),
        controller.signal,
      ),
    ).rejects.toThrow('MISSKEY_NOTE_TOO_LONG');
  });

  it('fails closed when disconnected or given invalid inputs', async () => {
    const allowlist = new MisskeyServerOriginAllowlist(null, []);
    const store = new MisskeyConnectionStore(null, allowlist);
    const draftStore = new MisskeyDraftStore(null);
    const mock = createMockIntegrationClient([]);
    const companion = new MisskeyFediverseCompanion(mock.client, store, allowlist, draftStore);
    const controller = new AbortController();

    // All three operations must fail closed with MISSKEY_NOT_CONNECTED when disconnected
    await expect(
      companion.executeOperation(FEDIVERSE_LIST_TIMELINE_OP, '{}', controller.signal),
    ).rejects.toThrow('MISSKEY_NOT_CONNECTED');

    await expect(
      companion.executeOperation(
        FEDIVERSE_SEARCH_NOTES_OP,
        JSON.stringify({ query: 'misskey' }),
        controller.signal,
      ),
    ).rejects.toThrow('MISSKEY_NOT_CONNECTED');

    await expect(
      companion.executeOperation(
        FEDIVERSE_CREATE_DRAFT_OP,
        JSON.stringify({ text: 'Draft while disconnected' }),
        controller.signal,
      ),
    ).rejects.toThrow('MISSKEY_NOT_CONNECTED');

    // Connect and verify strict input validation
    const server = await startMisskeyWireTestServer();
    cleanups.push(() => server.close());
    await store.save({
      serverUrl: server.origin,
      apiToken: server.apiToken,
      maxNoteTextLength: 1500,
    });

    await expect(
      companion.executeOperation(FEDIVERSE_LIST_TIMELINE_OP, '{bad-json', controller.signal),
    ).rejects.toThrow('MISSKEY_INVALID_INPUT');

    await expect(
      companion.executeOperation(
        FEDIVERSE_LIST_TIMELINE_OP,
        JSON.stringify({ timeline: 'global' }),
        controller.signal,
      ),
    ).rejects.toThrow('MISSKEY_INVALID_INPUT');

    await expect(
      companion.executeOperation(
        FEDIVERSE_SEARCH_NOTES_OP,
        JSON.stringify({ query: '', extra: 1 }),
        controller.signal,
      ),
    ).rejects.toThrow('MISSKEY_INVALID_INPUT');

    await expect(
      companion.executeOperation(
        FEDIVERSE_CREATE_DRAFT_OP,
        JSON.stringify({ text: 'ok', visibility: 'secret' }),
        controller.signal,
      ),
    ).rejects.toThrow('MISSKEY_INVALID_INPUT');
  });

  it('registers provider, serves polled calls, and unregisters cleanly on stop()', async () => {
    const server = await startMisskeyWireTestServer();
    cleanups.push(() => server.close());

    const allowlist = new MisskeyServerOriginAllowlist(null, [server.origin]);
    const store = new MisskeyConnectionStore(null, allowlist);
    const draftStore = new MisskeyDraftStore(null);
    await store.save({
      serverUrl: server.origin,
      apiToken: server.apiToken,
      maxNoteTextLength: 1500,
    });

    const mock = createMockIntegrationClient([
      {
        callId: 'call-timeline-1',
        targetRef: 'target-misskey-1',
        consumerRef: 'consumer-app-1',
        operation: FEDIVERSE_LIST_TIMELINE_OP,
        inputJson: JSON.stringify({ timeline: 'home', limit: 5 }),
      },
      {
        callId: 'call-invalid-2',
        targetRef: 'target-misskey-1',
        consumerRef: 'consumer-app-1',
        operation: FEDIVERSE_SEARCH_NOTES_OP,
        inputJson: JSON.stringify({ forbiddenKey: true }),
      },
    ]);

    const companion = new MisskeyFediverseCompanion(mock.client, store, allowlist, draftStore);
    const servePromise = companion.serve();

    await new Promise((resolve) => setTimeout(resolve, 120));
    companion.stop();
    await servePromise;

    expect(mock.registered).toEqual([
      {
        integrationId: MISSKEY_FEDIVERSE_INTEGRATION_ID,
        operationNames: [
          FEDIVERSE_LIST_TIMELINE_OP,
          FEDIVERSE_SEARCH_NOTES_OP,
          FEDIVERSE_CREATE_DRAFT_OP,
        ],
      },
    ]);

    const timelineCompletion = mock.completions.find((c) => c.callId === 'call-timeline-1');
    expect(timelineCompletion?.errorCode).toBe('');
    expect(JSON.parse(timelineCompletion?.resultJson || '{}').count).toBe(2);

    const invalidCompletion = mock.completions.find((c) => c.callId === 'call-invalid-2');
    expect(invalidCompletion?.errorCode).toBe('MISSKEY_INVALID_INPUT');
    expect(invalidCompletion?.resultJson).toBe('');

    expect(mock.unregistered).toEqual(['target-misskey-1']);
  });
});
