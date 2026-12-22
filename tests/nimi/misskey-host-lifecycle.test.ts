import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { NimiElectronAppBusinessServices } from '@nimiplatform/kit/shell/electron/main';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  attachPassiveNimiLifecycle,
  registerActiveNimiOperation,
  type NimiAppScope,
  type NimiAppSessionSnapshot,
  type NimiLifecycleState,
  type NimiShellElement,
} from '@/nimi/runtime';
import {
  MisskeyConnectionStore,
  MisskeyConnectionSupersededError,
  MisskeyServerOriginAllowlist,
  toPublicConnectionProfile,
  verifyMisskeyServerConnection,
  type MisskeySecretCipher,
  type VerifiedMisskeyConnection,
} from '../../src-electron/misskey-proxy';
import {
  createMisskeyConnectionMutationCoordinator,
  createMisskeySessionLifecycleHandlers,
  type StoppableMisskeyCompanion,
} from '../../src-electron/session-lifecycle';
import { startMisskeyWireTestServer } from './misskey-test-server';

describe('Misskey Electron host session invalidation, connectionMutationEpoch & passive renderer lifecycle', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it('unconditionally stops companion and resets renderer on onSessionInvalidated with ZERO cause.retryable retention', () => {
    let serveCalls = 0;
    let stopCalls = 0;
    let resetCalls = 0;

    const fakeServices = {} as NimiElectronAppBusinessServices;
    const handlers = createMisskeySessionLifecycleHandlers({
      createCompanion: (): StoppableMisskeyCompanion => ({
        async serve() {
          serveCalls += 1;
        },
        stop() {
          stopCalls += 1;
        },
      }),
      resetRenderer: () => {
        resetCalls += 1;
      },
    });

    // 1. Even if caller passes { retryable: true }, onSessionInvalidated MUST stop companion and reset renderer
    handlers.onSessionReady(fakeServices);
    expect(serveCalls).toBe(1);
    handlers.onSessionInvalidated({ reason: 'disconnected', retryable: true });
    expect(stopCalls).toBe(1);
    expect(resetCalls).toBe(1);

    // 2. Signed-out / revoked / undefined causes all behave identically and unconditionally
    handlers.onSessionReady(fakeServices);
    expect(serveCalls).toBe(2);
    handlers.onSessionInvalidated({ reason: 'signed-out', retryable: false });
    expect(stopCalls).toBe(2);
    expect(resetCalls).toBe(2);

    handlers.onSessionReady(fakeServices);
    handlers.onSessionInvalidated({ reason: 'revoked', retryable: false });
    expect(stopCalls).toBe(3);
    expect(resetCalls).toBe(3);

    handlers.onSessionInvalidated(undefined);
    expect(resetCalls).toBe(4);
  });

  it('main.ts wires unconditional onSessionInvalidated (zero retryable) and connectionMutationEpoch', async () => {
    const mainSource = await readFile(
      path.resolve(process.cwd(), 'src-electron/main.ts'),
      'utf8',
    );
    expect(mainSource).toContain('onSessionInvalidated:');
    expect(mainSource).not.toMatch(/retryable/i);
    expect(mainSource).toContain('connectionMutationEpoch');
    expect(mainSource).toContain('createMisskeyConnectionMutationCoordinator');
  });

  it('connectionMutationEpoch prevents stale in-flight connect from resurrecting cleared state or binding wrong credentials', async () => {
    const serverA = await startMisskeyWireTestServer({
      apiToken: 'token-slow-alpha',
      instanceName: 'Slow Alpha',
      maxNoteTextLength: 1000,
    });
    const serverB = await startMisskeyWireTestServer({
      apiToken: 'token-fast-beta',
      instanceName: 'Fast Beta',
      maxNoteTextLength: 600,
    });
    cleanups.push(() => serverA.close());
    cleanups.push(() => serverB.close());

    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'misskey-epoch-race-'));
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

    let connectionMutationEpoch = 0;
    let releaseSlowVerify: (() => void) | null = null;
    let slowVerifyStartedResolve: (() => void) | null = null;
    const slowVerifyStarted = new Promise<void>((resolve) => {
      slowVerifyStartedResolve = resolve;
    });

    const coordinator = createMisskeyConnectionMutationCoordinator({
      getConnectionStore: () => store,
      getEpoch: () => connectionMutationEpoch,
      bumpEpoch: () => {
        connectionMutationEpoch += 1;
        return connectionMutationEpoch;
      },
      verifyConnection: async (opts): Promise<VerifiedMisskeyConnection> => {
        const verified = await verifyMisskeyServerConnection({
          serverUrl: opts.serverUrl,
          apiToken: opts.apiToken,
        });
        if (opts.serverUrl === serverA.origin) {
          slowVerifyStartedResolve?.();
          await new Promise<void>((resolve) => {
            releaseSlowVerify = resolve;
          });
        }
        return verified;
      },
      toResult: (saved) => toPublicConnectionProfile(saved),
    });

    // Scenario 1: Slow connect(A) interrupted by disconnect() -> MUST NOT resurrect cleared state
    const slowConnectPromise = coordinator.connect({
      serverUrl: serverA.origin,
      apiToken: serverA.apiToken,
    });
    await slowVerifyStarted;

    await coordinator.disconnect();
    releaseSlowVerify?.();

    await expect(slowConnectPromise).rejects.toBeInstanceOf(MisskeyConnectionSupersededError);
    expect(store.get()).toBeNull();
    expect(allowlist.list()).toEqual([]);
    await expect(readFile(connPath, 'utf8')).rejects.toThrow();

    // Scenario 2: Slow connect(A) superseded by fast connect(B) -> B wins, A never overwrites B
    let releaseSlowVerify2: (() => void) | null = null;
    let slowVerify2StartedResolve: (() => void) | null = null;
    const slowVerify2Started = new Promise<void>((resolve) => {
      slowVerify2StartedResolve = resolve;
    });

    const coordinator2 = createMisskeyConnectionMutationCoordinator({
      getConnectionStore: () => store,
      getEpoch: () => connectionMutationEpoch,
      bumpEpoch: () => {
        connectionMutationEpoch += 1;
        return connectionMutationEpoch;
      },
      verifyConnection: async (opts): Promise<VerifiedMisskeyConnection> => {
        const verified = await verifyMisskeyServerConnection({
          serverUrl: opts.serverUrl,
          apiToken: opts.apiToken,
        });
        if (opts.serverUrl === serverA.origin) {
          slowVerify2StartedResolve?.();
          await new Promise<void>((resolve) => {
            releaseSlowVerify2 = resolve;
          });
        }
        return verified;
      },
      toResult: (saved) => toPublicConnectionProfile(saved),
    });

    const slowConnectA = coordinator2.connect({
      serverUrl: serverA.origin,
      apiToken: serverA.apiToken,
    });
    await slowVerify2Started;

    const fastConnectB = await coordinator2.connect({
      serverUrl: serverB.origin,
      apiToken: serverB.apiToken,
    });
    expect(fastConnectB.serverOrigin).toBe(serverB.origin);
    expect(fastConnectB.instanceName).toBe('Fast Beta');

    releaseSlowVerify2?.();
    await expect(slowConnectA).rejects.toBeInstanceOf(MisskeyConnectionSupersededError);

    // Active store, allowlist, and disk file remain strictly bound to Instance B
    expect(store.get()?.serverOrigin).toBe(serverB.origin);
    expect(store.getApiTokenForOrigin(serverB.origin)).toBe(serverB.apiToken);
    expect(store.getApiTokenForOrigin(serverA.origin)).toBeNull();
    expect(allowlist.list()).toEqual([serverB.origin]);

    const onDisk = JSON.parse(await readFile(connPath, 'utf8')) as { serverUrl?: string };
    expect(onDisk.serverUrl).toBe(serverB.origin);
  });

  function connected(connection: string, account = 'identity-1'): NimiAppSessionSnapshot {
    const scope = { viewKey: connection, signal: new AbortController().signal } as NimiAppScope;
    return {
      identity: { status: 'signed-in', user: null, viewKey: account, signal: new AbortController().signal },
      runtime: { status: 'connected', scope }, issue: null, busy: 'none', pendingRevocation: false,
      revoked: false, view: { viewKey: connection, scope }, webView: null,
    };
  }

  it('reads a Desktop snapshot at mount and stops an interrupted Misskey Copilot operation without replay', () => {
    const initial = connected('connection-1');
    const shell = Object.assign(new EventTarget(), { snapshot: initial });
    const clear = vi.fn();
    const interrupted = vi.fn();
    const states: NimiLifecycleState[] = [];
    const binding = attachPassiveNimiLifecycle({
      shell: shell as unknown as NimiShellElement,
      onAccountSessionCleared: clear,
      onTransientDisconnect: interrupted,
      onStateChange: next => states.push(next),
    });
    expect(states[states.length - 1]?.viewKey).toBe('connection-1');
    expect(clear).not.toHaveBeenCalled();
    const cancel = vi.fn();
    const unregister = registerActiveNimiOperation(cancel);
    const publish = (snapshot: NimiAppSessionSnapshot) => {
      shell.snapshot = snapshot;
      shell.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot } }));
    };
    publish({ ...initial, runtime: { status: 'recovering' }, view: { viewKey: 'connection-1', scope: null } });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(interrupted).toHaveBeenCalledTimes(1);
    expect(clear).not.toHaveBeenCalled();
    publish(connected('connection-2'));
    expect(states[states.length - 1]?.viewKey).toBe('connection-2');
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(clear).not.toHaveBeenCalled();
    publish(connected('connection-3', 'other-account'));
    expect(clear).toHaveBeenCalledTimes(1);
    const revoked: NimiAppSessionSnapshot = {
      ...initial, identity: { status: 'signed-out' }, runtime: { status: 'disconnected' },
      view: null, revoked: true, issue: null,
    };
    publish(revoked);
    publish({ ...revoked, runtime: { status: 'disconnected', reason: 'signed-out' }, pendingRevocation: true });
    expect(states[states.length - 1]?.revocationLatched).toBe(true);
    expect(clear).toHaveBeenCalledTimes(2);
    publish({ ...revoked, revoked: false, runtime: { status: 'disconnected', reason: 'signed-out' } });
    expect(states[states.length - 1]?.revocationLatched).toBe(false);
    expect(clear).toHaveBeenCalledTimes(3);
    unregister();
    binding();
    publish(revoked);
    expect(clear).toHaveBeenCalledTimes(3);
  });

  it('handles a revoked first mount and uses the admitted key across a retained connection change', () => {
    const initial = connected('connection-a');
    const shell = Object.assign(new EventTarget(), {
      snapshot: { ...initial, revoked: true, view: null } as NimiAppSessionSnapshot,
    });
    const clear = vi.fn();
    const states: NimiLifecycleState[] = [];
    const binding = attachPassiveNimiLifecycle({
      shell: shell as unknown as NimiShellElement,
      onAccountSessionCleared: clear,
      onStateChange: next => states.push(next),
    });
    expect(states[states.length - 1]?.revocationLatched).toBe(true);
    expect(clear).toHaveBeenCalledTimes(1);
    for (const candidate of [initial, null, connected('connection-b')]) {
      const view = { viewKey: 'workspace', scope: candidate?.view?.scope ?? null };
      shell.snapshot = {
        ...initial, runtime: candidate?.runtime ?? { status: 'recovering' }, view, webView: view,
      };
      shell.dispatchEvent(new Event('nimi:scope-change'));
      shell.dispatchEvent(new Event('nimi:state-change'));
      expect(states[states.length - 1]?.viewKey).toBe('workspace');
      expect(states[states.length - 1]?.revocationLatched).toBe(false);
    }
    expect(clear).toHaveBeenCalledTimes(1);
    binding();
  });

});
