import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { NimiElectronAppBusinessServices } from '@nimiplatform/kit/shell/electron/main';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  attachPassiveNimiLifecycle,
  registerActiveNimiOperation,
  resolveNimiViewKey,
  REVOCATION_REASON_CODES,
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

function createFakeScope(viewKey: string): NimiAppScope {
  return {
    client: {} as NimiAppScope['client'],
    features: {} as NimiAppScope['features'],
    signal: new AbortController().signal,
    viewKey,
  };
}

function createMockShell(initialSnapshot?: NimiAppSessionSnapshot): EventTarget & {
  snapshot?: NimiAppSessionSnapshot;
} {
  const target = new EventTarget() as EventTarget & { snapshot?: NimiAppSessionSnapshot };
  if (initialSnapshot !== undefined) {
    target.snapshot = initialSnapshot;
  }
  return target;
}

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

  it('resolves unified viewKey precedence (ev.detail.viewKey ?? snapshot?.webView?.viewKey ?? scope?.viewKey ?? null)', () => {
    const scope = createFakeScope('scope-key');
    const snapshotWithWebView: NimiAppSessionSnapshot = {
      identity: { status: 'signed-in', user: null, viewKey: 'identity-1', signal: scope.signal },
      runtime: { status: 'connected', scope },
      busy: 'none',
      issue: null,
      pendingRevocation: false,
      webView: { viewKey: 'webview-key', scope },
    };
    const snapshotDesktopNullWebView: NimiAppSessionSnapshot = {
      ...snapshotWithWebView,
      webView: null,
    };

    expect(
      resolveNimiViewKey({
        eventViewKey: 'event-key',
        snapshot: snapshotWithWebView,
        scope,
      }),
    ).toBe('event-key');
    expect(
      resolveNimiViewKey({
        eventViewKey: undefined,
        snapshot: snapshotWithWebView,
        scope,
      }),
    ).toBe('webview-key');
    expect(
      resolveNimiViewKey({
        eventViewKey: null,
        snapshot: snapshotDesktopNullWebView,
        scope,
      }),
    ).toBe('scope-key');
    expect(
      resolveNimiViewKey({
        eventViewKey: null,
        snapshot: snapshotDesktopNullWebView,
        scope: null,
      }),
    ).toBeNull();
  });

  it('enforces revocation-first for snapshot.pendingRevocation and all 6 canonical app-shell@0.27.0 REVOCATION_REASON_CODES, and clears latch on explicit signed-out', () => {
    const canonicalCodes = [
      'RUNTIME_CLIENT_SOURCE_PAUSED',
      'RUNTIME_CLIENT_NOT_ADMITTED',
      'SOURCE_NOT_ALLOWED',
      'RUNTIME_CLIENT_CONTEXT_INVALID',
      'PRIMARY_RUNTIME_BINDING_CHANGED',
      'RUNTIME_CLIENT_SOURCE_CHANGED',
    ] as const;
    expect(REVOCATION_REASON_CODES.size).toBe(6);
    for (const code of canonicalCodes) {
      expect(REVOCATION_REASON_CODES.has(code)).toBe(true);
    }

    for (const code of canonicalCodes) {
      const scope = createFakeScope('connection-1');
      const connectedSnapshot: NimiAppSessionSnapshot = {
        identity: { status: 'signed-in', user: null, viewKey: 'identity-1', signal: scope.signal },
        runtime: { status: 'connected', scope },
        busy: 'none',
        issue: null,
        pendingRevocation: false,
        webView: null,
      };
      const shell = createMockShell(connectedSnapshot);
      const onCleared = vi.fn();
      const states: NimiLifecycleState[] = [];

      const detach = attachPassiveNimiLifecycle({
        shell: shell as unknown as NimiShellElement,
        onAccountSessionCleared: onCleared,
        onStateChange: (s) => states.push(s),
      });

      try {
        // Revocation-first via issue.reasonCode on state-change (even if runtime/identity look present)
        const revokedSnapshot: NimiAppSessionSnapshot = {
          identity: { status: 'signed-in', user: null, viewKey: 'identity-1', signal: scope.signal },
          runtime: { status: 'unavailable' },
          busy: 'none',
          issue: { area: 'runtime', message: 'Revoked', reasonCode: code },
          pendingRevocation: false,
          webView: null,
        };
        shell.snapshot = revokedSnapshot;
        shell.dispatchEvent(
          new CustomEvent('nimi:state-change', { detail: { snapshot: revokedSnapshot } }),
        );
        expect(onCleared).toHaveBeenCalledTimes(1);
        expect(states[states.length - 1]).toMatchObject({
          posture: 'revoked',
          revocationLatched: true,
          viewKey: null,
          scope: null,
        });

        // Unexpected (non-explicit) signed-out snapshot MUST NOT clear revocation latch
        const unexpectedSignedOutSnapshot: NimiAppSessionSnapshot = {
          identity: { status: 'signed-out' },
          runtime: { status: 'disconnected' },
          busy: 'none',
          issue: null,
          pendingRevocation: false,
          webView: null,
        };
        shell.snapshot = unexpectedSignedOutSnapshot;
        shell.dispatchEvent(
          new CustomEvent('nimi:state-change', {
            detail: { snapshot: unexpectedSignedOutSnapshot },
          }),
        );
        expect(states[states.length - 1]?.revocationLatched).toBe(true);
        expect(states[states.length - 1]?.posture).toBe('revoked');

        // Explicit signed-out MUST clear revocation latch & private state
        const explicitSignedOutSnapshot: NimiAppSessionSnapshot = {
          identity: { status: 'signed-out' },
          runtime: { status: 'disconnected', reason: 'signed-out' },
          busy: 'none',
          issue: null,
          pendingRevocation: false,
          webView: null,
        };
        shell.snapshot = explicitSignedOutSnapshot;
        shell.dispatchEvent(
          new CustomEvent('nimi:state-change', {
            detail: { snapshot: explicitSignedOutSnapshot },
          }),
        );
        expect(onCleared).toHaveBeenCalledTimes(2);
        expect(states[states.length - 1]).toMatchObject({
          posture: 'signed-out',
          revocationLatched: false,
          viewKey: null,
          scope: null,
        });
      } finally {
        detach();
      }
    }

    // snapshot.pendingRevocation === true takes precedence even alongside identity: signed-out + runtime.reason: signed-out
    const pendingRevShell = createMockShell();
    const pendingStates: NimiLifecycleState[] = [];
    const pendingCleared = vi.fn();
    const detachPending = attachPassiveNimiLifecycle({
      shell: pendingRevShell as unknown as NimiShellElement,
      onAccountSessionCleared: pendingCleared,
      onStateChange: (s) => pendingStates.push(s),
    });
    try {
      const pendingSnapshot: NimiAppSessionSnapshot = {
        identity: { status: 'signed-out' },
        runtime: { status: 'disconnected', reason: 'signed-out' },
        busy: 'none',
        issue: null,
        pendingRevocation: true,
        webView: null,
      };
      pendingRevShell.snapshot = pendingSnapshot;
      pendingRevShell.dispatchEvent(
        new CustomEvent('nimi:state-change', { detail: { snapshot: pendingSnapshot } }),
      );
      expect(pendingCleared).toHaveBeenCalledTimes(1);
      expect(pendingStates[pendingStates.length - 1]).toMatchObject({
        posture: 'revoked',
        revocationLatched: true,
        viewKey: null,
        scope: null,
      });
    } finally {
      detachPending();
    }
  });

  it('handles Desktop webView === null consistently across nimi:scope-change and same-tick nimi:state-change, while preserving transient disconnect behavior', () => {
    const scope1 = createFakeScope('connection-1');
    const desktopConnectedSnapshot: NimiAppSessionSnapshot = {
      identity: { status: 'signed-in', user: null, viewKey: 'identity-1', signal: scope1.signal },
      runtime: { status: 'connected', scope: scope1 },
      busy: 'none',
      issue: null,
      pendingRevocation: false,
      webView: null,
    };
    const desktopDisconnectedSnapshot: NimiAppSessionSnapshot = {
      identity: { status: 'unavailable' },
      runtime: { status: 'unavailable' },
      busy: 'none',
      issue: null,
      pendingRevocation: false,
      webView: null,
    };

    const shell = createMockShell();
    const cancelSpy = vi.fn();
    const onTransient = vi.fn();
    const onCleared = vi.fn();
    const states: NimiLifecycleState[] = [];

    const detach = attachPassiveNimiLifecycle({
      shell: shell as unknown as NimiShellElement,
      onTransientDisconnect: onTransient,
      onAccountSessionCleared: onCleared,
      onStateChange: (s) => states.push(s),
    });
    const unregister = registerActiveNimiOperation(cancelSpy);

    try {
      // Same-tick Desktop connect (webView === null): scope-change + state-change resolve identical viewKey ('connection-1')
      shell.snapshot = desktopConnectedSnapshot;
      shell.dispatchEvent(
        new CustomEvent('nimi:scope-change', {
          detail: { scope: scope1, viewKey: 'connection-1', retained: false, reason: 'connected' },
        }),
      );
      shell.dispatchEvent(
        new CustomEvent('nimi:state-change', {
          detail: { snapshot: desktopConnectedSnapshot },
        }),
      );
      expect(states).toHaveLength(1);
      expect(states[0]).toMatchObject({
        posture: 'connected',
        viewKey: 'connection-1',
        revocationLatched: false,
      });

      // Same-tick Desktop disconnect (webView === null): scope-change + state-change clear ONCE with zero flapping
      shell.snapshot = desktopDisconnectedSnapshot;
      shell.dispatchEvent(
        new CustomEvent('nimi:scope-change', {
          detail: { scope: null, viewKey: null, retained: false, reason: 'session-changed' },
        }),
      );
      shell.dispatchEvent(
        new CustomEvent('nimi:state-change', {
          detail: { snapshot: desktopDisconnectedSnapshot },
        }),
      );
      expect(cancelSpy).toHaveBeenCalledTimes(1);
      expect(onTransient).toHaveBeenCalledTimes(0);
      expect(onCleared).toHaveBeenCalledTimes(1);
      expect(states).toHaveLength(2);
      expect(states[1]).toMatchObject({
        posture: 'idle',
        viewKey: null,
        revocationLatched: false,
        scope: null,
      });
    } finally {
      unregister();
      detach();
    }

    // Transient disconnect with retained view (e.g., retained: true): aborts in-flight AI work, does NOT clear account session
    const target = new EventTarget();
    const cancelTransientSpy = vi.fn();
    const onRetainedTransient = vi.fn();
    const onRetainedCleared = vi.fn();
    const detachRetained = attachPassiveNimiLifecycle({
      shell: target as unknown as NimiShellElement,
      onTransientDisconnect: onRetainedTransient,
      onAccountSessionCleared: onRetainedCleared,
    });
    const unregisterTransient = registerActiveNimiOperation(cancelTransientSpy);

    try {
      target.dispatchEvent(
        new CustomEvent('nimi:scope-change', {
          detail: { scope: null, viewKey: 'web-1-1', retained: true, reason: 'transient-disconnect' },
        }),
      );
      expect(cancelTransientSpy).toHaveBeenCalledTimes(1);
      expect(onRetainedTransient).toHaveBeenCalledTimes(1);
      expect(onRetainedCleared).toHaveBeenCalledTimes(0);

      // Signed-out (retained: false): triggers onAccountSessionCleared
      target.dispatchEvent(
        new CustomEvent('nimi:scope-change', {
          detail: { scope: null, viewKey: null, retained: false, reason: 'signed-out' },
        }),
      );
      expect(onRetainedCleared).toHaveBeenCalledTimes(1);

      // Revoked: triggers onAccountSessionCleared
      target.dispatchEvent(new CustomEvent('nimi:revoked'));
      expect(onRetainedCleared).toHaveBeenCalledTimes(2);
    } finally {
      unregisterTransient();
      detachRetained();
    }
  });
});
