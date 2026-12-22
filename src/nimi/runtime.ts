import {
  getNimiShell,
  isNimiConnectionRequiredResult,
  NIMI_CONNECTION_REQUIRED_REASON_CODE,
  requireNimiRuntime,
  waitForNimiShell,
  type NimiAppScope,
  type NimiAppSessionSnapshot,
  type NimiRequireRuntimeBlockedResult,
  type NimiRequireRuntimeOptions,
  type NimiRequireRuntimeResult,
  type NimiScopeChangeReason,
  type NimiShellElement,
} from '@nimiplatform/app-shell';

export {
  getNimiShell,
  isNimiConnectionRequiredResult,
  NIMI_CONNECTION_REQUIRED_REASON_CODE,
  requireNimiRuntime,
  waitForNimiShell,
};
export type {
  NimiAppScope,
  NimiAppSessionSnapshot,
  NimiRequireRuntimeBlockedResult,
  NimiRequireRuntimeOptions,
  NimiRequireRuntimeResult,
  NimiScopeChangeReason,
  NimiShellElement,
};

export type RequireRuntimeFn = (
  options?: NimiRequireRuntimeOptions,
) => Promise<NimiRequireRuntimeResult>;

/**
 * Canonical revocation reason codes from `@nimiplatform/app-shell@0.27.0`.
 */
export const REVOCATION_REASON_CODES: ReadonlySet<string> = new Set([
  'RUNTIME_CLIENT_SOURCE_PAUSED',
  'RUNTIME_CLIENT_NOT_ADMITTED',
  'SOURCE_NOT_ALLOWED',
  'RUNTIME_CLIENT_CONTEXT_INVALID',
  'PRIMARY_RUNTIME_BINDING_CHANGED',
  'RUNTIME_CLIENT_SOURCE_CHANGED',
]);

export type NimiLifecyclePosture =
  | 'idle'
  | 'connected'
  | 'transient-disconnect'
  | 'manual-disconnect'
  | 'signed-out'
  | 'revoked';

export interface NimiLifecycleState {
  readonly posture: NimiLifecyclePosture;
  readonly viewKey: string | null;
  readonly revocationLatched: boolean;
  readonly scope: NimiAppScope | null;
}

/**
 * Unified `viewKey` precedence matching `@nimiplatform/app-shell@0.27.0`:
 * `ev.detail.viewKey ?? snapshot?.webView?.viewKey ?? scope?.viewKey ?? null`
 */
export function resolveNimiViewKey(input: {
  readonly eventViewKey?: string | null;
  readonly snapshot?: NimiAppSessionSnapshot | null;
  readonly scope?: NimiAppScope | null;
}): string | null {
  return input.eventViewKey ?? input.snapshot?.webView?.viewKey ?? input.scope?.viewKey ?? null;
}

export function extractNimiScopeFromSnapshot(
  snapshot: NimiAppSessionSnapshot | null | undefined,
): NimiAppScope | null {
  if (!snapshot) {
    return null;
  }
  return snapshot.runtime.status === 'connected'
    ? snapshot.runtime.scope
    : (snapshot.webView?.scope ?? null);
}

export function isNimiSnapshotRevoked(
  snapshot: NimiAppSessionSnapshot | null | undefined,
  extraReasonCode?: string | null,
): boolean {
  if (extraReasonCode && REVOCATION_REASON_CODES.has(extraReasonCode)) {
    return true;
  }
  if (!snapshot) {
    return false;
  }
  return (
    Boolean(snapshot.pendingRevocation) ||
    REVOCATION_REASON_CODES.has(snapshot.issue?.reasonCode ?? '')
  );
}

const activeCancelHandlers = new Set<() => void>();

export function registerActiveNimiOperation(cancel: () => void): () => void {
  activeCancelHandlers.add(cancel);
  return () => {
    activeCancelHandlers.delete(cancel);
  };
}

export function abortAllActiveNimiOperations(): number {
  const handlers = [...activeCancelHandlers];
  activeCancelHandlers.clear();
  for (const cancel of handlers) {
    try {
      cancel();
    } catch {
      // Best-effort abort during disconnect or teardown.
    }
  }
  return handlers.length;
}

export interface PassiveNimiLifecycleCallbacks {
  readonly onAbortInFlightWork?: () => void;
  readonly onTransientDisconnect?: () => void;
  readonly onAccountSessionCleared?: () => void;
  readonly onStateChange?: (state: NimiLifecycleState) => void;
  readonly shell?: NimiShellElement | null;
}

function readShellSnapshot(shell: NimiShellElement | null): NimiAppSessionSnapshot | undefined {
  if (!shell) {
    return undefined;
  }
  const candidate = (shell as { readonly snapshot?: NimiAppSessionSnapshot }).snapshot;
  if (!candidate || typeof candidate !== 'object' || !('runtime' in candidate)) {
    return undefined;
  }
  return candidate;
}

/**
 * Passively attaches `@nimiplatform/app-shell@0.27.0` lifecycle listeners to the
 * sibling `<nimi-shell>`:
 * - NEVER invokes `requireNimiRuntime` on startup.
 * - Uses unified `viewKey` precedence (`ev.detail.viewKey ?? snapshot?.webView?.viewKey ?? scope?.viewKey ?? null`).
 * - Applies revocation-first checks (`snapshot.pendingRevocation` + all 6 canonical `REVOCATION_REASON_CODES`).
 * - Clears revocation latch and private Nimi state on explicit `signed-out`.
 * - Handles Desktop `webView === null` consistently across `nimi:scope-change` and same-tick `nimi:state-change`.
 * - Retains connected Misskey instance state and drafts across transient disconnects, only aborting in-flight AI turns.
 */
export function attachPassiveNimiLifecycle(
  callbacks: PassiveNimiLifecycleCallbacks = {},
): () => void {
  let disposed = false;
  let boundShell: NimiShellElement | null = null;
  let state: NimiLifecycleState = {
    posture: 'idle',
    viewKey: null,
    revocationLatched: false,
    scope: null,
  };

  const publishState = (next: NimiLifecycleState) => {
    const changed =
      next.posture !== state.posture ||
      next.viewKey !== state.viewKey ||
      next.revocationLatched !== state.revocationLatched ||
      next.scope !== state.scope;
    state = next;
    if (changed) {
      callbacks.onStateChange?.(state);
    }
  };

  const enterRevoked = () => {
    const alreadySettled =
      state.posture === 'revoked' &&
      state.revocationLatched &&
      state.scope === null &&
      state.viewKey === null;
    abortAllActiveNimiOperations();
    if (!alreadySettled) {
      callbacks.onAbortInFlightWork?.();
      callbacks.onAccountSessionCleared?.();
    }
    publishState({
      posture: 'revoked',
      viewKey: null,
      revocationLatched: true,
      scope: null,
    });
  };

  const enterSignedOut = (clearPrivate: boolean) => {
    const alreadySettled =
      state.posture === 'signed-out' &&
      !state.revocationLatched &&
      state.scope === null &&
      state.viewKey === null;
    abortAllActiveNimiOperations();
    if (clearPrivate && !alreadySettled) {
      callbacks.onAbortInFlightWork?.();
      callbacks.onAccountSessionCleared?.();
    }
    publishState({
      posture: 'signed-out',
      viewKey: null,
      revocationLatched: false,
      scope: null,
    });
  };

  const applyTransition = (input: {
    readonly snapshot?: NimiAppSessionSnapshot;
    readonly scope: NimiAppScope | null;
    readonly eventViewKey?: string | null;
    readonly retainedHint?: boolean;
    readonly reason?: NimiScopeChangeReason | string;
    readonly isInitialSnapshot?: boolean;
  }) => {
    const { snapshot, scope, eventViewKey, retainedHint, reason, isInitialSnapshot } = input;

    // 1. Revocation-first: pendingRevocation, any canonical revocation reasonCode, or reason === 'revoked'
    if (reason === 'revoked' || isNimiSnapshotRevoked(snapshot)) {
      enterRevoked();
      return;
    }

    const explicitSignedOut =
      reason === 'signed-out' ||
      (snapshot?.identity.status === 'signed-out' &&
        snapshot.runtime.status === 'disconnected' &&
        snapshot.runtime.reason === 'signed-out');

    // 2. Explicit signed-out clears revocation latch and private Nimi state
    if (explicitSignedOut) {
      enterSignedOut(!isInitialSnapshot);
      return;
    }

    // Non-explicit signed-out snapshot (e.g., initial unauthenticated state or unexpected sign-out)
    if (snapshot?.identity.status === 'signed-out' && scope === null) {
      if (state.revocationLatched) {
        abortAllActiveNimiOperations();
        return;
      }
      const hadActive = state.posture === 'connected' || state.posture === 'transient-disconnect';
      enterSignedOut(!isInitialSnapshot && hadActive);
      return;
    }

    const resolvedViewKey = resolveNimiViewKey({
      eventViewKey,
      snapshot,
      scope,
    });

    // 3. Connected scope
    if (scope !== null) {
      const viewKeyChanged =
        state.viewKey !== null &&
        resolvedViewKey !== null &&
        state.viewKey !== resolvedViewKey;
      const scopeChanged = state.scope !== null && state.scope !== scope;
      if (viewKeyChanged || scopeChanged) {
        abortAllActiveNimiOperations();
        callbacks.onAbortInFlightWork?.();
      }
      publishState({
        posture: 'connected',
        viewKey: resolvedViewKey,
        revocationLatched: false,
        scope,
      });
      return;
    }

    // 4. Disconnected (scope === null): keep revocation latch if active
    if (state.revocationLatched) {
      abortAllActiveNimiOperations();
      return;
    }

    const manualDisconnect =
      reason === 'manual-disconnect' ||
      (snapshot?.runtime.status === 'disconnected' &&
        snapshot.runtime.reason === 'manual-disconnect');

    if (manualDisconnect) {
      const alreadyManual =
        state.posture === 'manual-disconnect' && state.scope === null && state.viewKey === null;
      abortAllActiveNimiOperations();
      if (!isInitialSnapshot && !alreadyManual) {
        callbacks.onAbortInFlightWork?.();
        callbacks.onAccountSessionCleared?.();
      }
      publishState({
        posture: 'manual-disconnect',
        viewKey: null,
        revocationLatched: false,
        scope: null,
      });
      return;
    }

    // Desktop `webView === null` consistency: when snapshot is present, retained requires `webView !== null`.
    const isRetained =
      snapshot !== undefined
        ? snapshot.webView !== null && (retainedHint ?? true)
        : retainedHint === true;

    if (isRetained) {
      const retainedViewKey = resolvedViewKey ?? state.viewKey;
      const alreadyTransient =
        state.posture === 'transient-disconnect' &&
        state.viewKey === retainedViewKey &&
        state.scope === null;
      abortAllActiveNimiOperations();
      if (!alreadyTransient) {
        callbacks.onAbortInFlightWork?.();
        callbacks.onTransientDisconnect?.();
      }
      publishState({
        posture: 'transient-disconnect',
        viewKey: retainedViewKey,
        revocationLatched: false,
        scope: null,
      });
      return;
    }

    const hadActiveOrRetained =
      state.posture === 'connected' || state.posture === 'transient-disconnect';
    const shouldClearPrivate =
      !isInitialSnapshot && (hadActiveOrRetained || reason === 'session-changed');
    abortAllActiveNimiOperations();
    if (shouldClearPrivate) {
      callbacks.onAbortInFlightWork?.();
      callbacks.onAccountSessionCleared?.();
    }
    publishState({
      posture: 'idle',
      viewKey: null,
      revocationLatched: false,
      scope: null,
    });
  };

  const onScopeChange = (event: Event) => {
    const detail = (
      event as CustomEvent<{
        scope?: NimiAppScope | null;
        viewKey?: string | null;
        retained?: boolean;
        reason?: NimiScopeChangeReason | string;
      }>
    ).detail;
    const snapshot = readShellSnapshot(boundShell);
    applyTransition({
      snapshot,
      scope: detail?.scope ?? null,
      eventViewKey: detail?.viewKey,
      retainedHint: detail?.retained,
      reason: detail?.reason,
    });
  };

  const onStateChange = (event: Event) => {
    const detail = (
      event as CustomEvent<{
        snapshot?: NimiAppSessionSnapshot;
      }>
    ).detail;
    const snapshot = detail?.snapshot ?? readShellSnapshot(boundShell);
    if (!snapshot) {
      return;
    }
    applyTransition({
      snapshot,
      scope: extractNimiScopeFromSnapshot(snapshot),
    });
  };

  const onDisconnected = (event: Event) => {
    const detail = (
      event as CustomEvent<{ retained?: boolean; manual?: boolean }>
    ).detail;
    const snapshot = readShellSnapshot(boundShell);
    if (isNimiSnapshotRevoked(snapshot)) {
      enterRevoked();
      return;
    }
    if (state.revocationLatched) {
      abortAllActiveNimiOperations();
      return;
    }
    const manual = detail?.manual === true;
    applyTransition({
      snapshot,
      scope: null,
      retainedHint: manual ? false : detail?.retained,
      reason: manual ? 'manual-disconnect' : undefined,
    });
  };

  const onRevoked = () => {
    enterRevoked();
  };

  const bind = (shell: NimiShellElement) => {
    if (disposed || boundShell === shell) return;
    boundShell = shell;
    const initialSnapshot = readShellSnapshot(shell);
    if (initialSnapshot) {
      applyTransition({
        snapshot: initialSnapshot,
        scope: extractNimiScopeFromSnapshot(initialSnapshot),
        isInitialSnapshot: true,
      });
    }
    shell.addEventListener('nimi:scope-change', onScopeChange);
    shell.addEventListener('nimi:state-change', onStateChange);
    shell.addEventListener('nimi:disconnected', onDisconnected);
    shell.addEventListener('nimi:revoked', onRevoked);
  };

  const immediate = callbacks.shell ?? getNimiShell();
  if (immediate) {
    bind(immediate);
  } else if (typeof document !== 'undefined') {
    void waitForNimiShell({ timeoutMs: 8_000 })
      .then((shell) => bind(shell))
      .catch(() => {
        // Standalone offline or unit-test environment without custom element upgrade.
      });
  }

  return () => {
    disposed = true;
    if (boundShell) {
      boundShell.removeEventListener('nimi:scope-change', onScopeChange);
      boundShell.removeEventListener('nimi:state-change', onStateChange);
      boundShell.removeEventListener('nimi:disconnected', onDisconnected);
      boundShell.removeEventListener('nimi:revoked', onRevoked);
      boundShell = null;
    }
  };
}
