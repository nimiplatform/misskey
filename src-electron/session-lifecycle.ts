import type { NimiElectronAppBusinessServices } from '@nimiplatform/kit/shell/electron/main';
import {
  MisskeyConnectionSupersededError,
  type MisskeyConnectionProfile,
  type MisskeyConnectionStore,
  type VerifiedMisskeyConnection,
} from './misskey-proxy.js';

export interface StoppableMisskeyCompanion {
  serve(): Promise<void>;
  stop(): void;
}

export interface MisskeySessionLifecycleDeps {
  readonly createCompanion: (
    services: NimiElectronAppBusinessServices,
  ) => StoppableMisskeyCompanion | null;
  readonly resetRenderer: () => void;
  readonly onCompanionError?: (error: unknown) => void;
}

export interface MisskeySessionLifecycleHandlers {
  readonly onSessionReady: (services: NimiElectronAppBusinessServices) => void;
  readonly onSessionInvalidated: (cause?: unknown) => void;
  readonly stopActiveCompanion: () => void;
}

/**
 * Creates the Electron main-process Nimi session lifecycle callbacks.
 * `onSessionInvalidated` ALWAYS stops the active companion and resets the
 * account-scoped renderer unconditionally (zero `cause.retryable` retention).
 */
export function createMisskeySessionLifecycleHandlers(
  deps: MisskeySessionLifecycleDeps,
): MisskeySessionLifecycleHandlers {
  let activeCompanion: StoppableMisskeyCompanion | undefined;

  const stopActiveCompanion = () => {
    activeCompanion?.stop();
    activeCompanion = undefined;
  };

  return {
    onSessionReady: (services) => {
      stopActiveCompanion();
      const nextCompanion = deps.createCompanion(services);
      if (!nextCompanion) {
        return;
      }
      activeCompanion = nextCompanion;
      void nextCompanion.serve().catch((error: unknown) => {
        deps.onCompanionError?.(error);
      });
    },
    onSessionInvalidated: () => {
      stopActiveCompanion();
      deps.resetRenderer();
    },
    stopActiveCompanion,
  };
}

export interface MisskeyConnectionMutationCoordinatorDeps<TResult> {
  readonly getConnectionStore: () => MisskeyConnectionStore | undefined;
  readonly verifyConnection: (options: {
    readonly serverUrl: string;
    readonly apiToken: string;
    readonly signal?: AbortSignal;
  }) => Promise<VerifiedMisskeyConnection>;
  readonly getEpoch: () => number;
  readonly bumpEpoch: () => number;
  readonly toResult: (saved: MisskeyConnectionProfile) => TResult;
}

export interface MisskeyConnectionMutationCoordinator<TResult> {
  readonly connect: (payload: {
    readonly serverUrl: string;
    readonly apiToken: string;
  }) => Promise<TResult>;
  readonly disconnect: () => Promise<{ readonly ok: true }>;
}

/**
 * Coordinates `misskey:connect` and `misskey:disconnect` mutations using a
 * monotonic `connectionMutationEpoch` so concurrent or stale connection switches
 * can NEVER resurrect cleared state or bind wrong credentials.
 */
export function createMisskeyConnectionMutationCoordinator<TResult>(
  deps: MisskeyConnectionMutationCoordinatorDeps<TResult>,
): MisskeyConnectionMutationCoordinator<TResult> {
  let activeVerifyAbort: AbortController | null = null;

  return {
    async connect(payload) {
      const store = deps.getConnectionStore();
      if (!store) {
        throw new Error('Misskey connection store is not initialized.');
      }

      activeVerifyAbort?.abort();
      const mutationEpoch = deps.bumpEpoch();
      const controller = new AbortController();
      activeVerifyAbort = controller;

      let verified: VerifiedMisskeyConnection;
      try {
        verified = await deps.verifyConnection({
          serverUrl: payload.serverUrl,
          apiToken: payload.apiToken,
          signal: controller.signal,
        });
      } catch (error) {
        if (deps.getEpoch() !== mutationEpoch) {
          throw new MisskeyConnectionSupersededError();
        }
        throw error;
      } finally {
        if (activeVerifyAbort === controller) {
          activeVerifyAbort = null;
        }
      }

      if (deps.getEpoch() !== mutationEpoch) {
        throw new MisskeyConnectionSupersededError();
      }

      const saved = await store.save(
        {
          serverUrl: verified.serverUrl,
          apiToken: payload.apiToken,
          instanceName: verified.instanceName,
          serverVersion: verified.serverVersion,
          maxNoteTextLength: verified.maxNoteTextLength,
          userId: verified.userId,
          username: verified.username,
          userDisplayName: verified.userDisplayName,
          avatarUrl: verified.avatarUrl,
        },
        {
          shouldCommit: () => deps.getEpoch() === mutationEpoch,
        },
      );

      if (deps.getEpoch() !== mutationEpoch) {
        throw new MisskeyConnectionSupersededError();
      }

      return deps.toResult(saved);
    },

    async disconnect() {
      deps.bumpEpoch();
      activeVerifyAbort?.abort();
      activeVerifyAbort = null;
      await deps.getConnectionStore()?.clear();
      return { ok: true };
    },
  };
}
