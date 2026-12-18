import {
  getNimiShell,
  isNimiConnectionRequiredResult,
  isNimiSlotReady,
  requireNimiRuntime,
  waitForNimiShell,
  type NimiRequireRuntimeOptions,
  type NimiRequireRuntimeResult,
  type NimiShellElement,
  type NimiShellSlotState,
} from '@nimiplatform/app-shell';
import type {
  NimiLocalAppTextMessage,
  NimiLocalAppTextTurnEvent,
} from '@nimiplatform/sdk/app';

export const SLOT_FEDIVERSE_COPILOT = 'fediverse_copilot';
export const DEFAULT_COPILOT_MAX_TOKENS = 2048;

export function isCopilotSlotReady(
  slot: NimiShellSlotState | null | undefined,
): boolean {
  if (!slot) return false;
  return isNimiSlotReady(slot);
}

export interface StreamFediverseTurnOptions {
  readonly feature?: string;
  readonly messages: readonly NimiLocalAppTextMessage[];
  readonly signal?: AbortSignal;
  readonly temperature?: number;
  readonly maxTokens?: number;
  readonly onDelta: (chunk: string, fullText: string) => void;
  readonly requireRuntimeFn?: (
    options?: NimiRequireRuntimeOptions,
  ) => Promise<NimiRequireRuntimeResult>;
}

export type StreamFediverseTurnResult =
  | { readonly status: 'completed'; readonly text: string }
  | { readonly status: 'canceled'; readonly text: string }
  | { readonly status: 'connection-required' }
  | { readonly status: 'failed'; readonly message: string; readonly text: string };

/**
 * Streams an on-demand AI Fediverse Studio turn through the declared `fediverse_copilot` slot.
 * Never prompts on cold load; cancels cleanly on caller abort or `scope.signal` abort.
 */
export async function streamFediverseTurn(
  options: StreamFediverseTurnOptions,
): Promise<StreamFediverseTurnResult> {
  const requireFn = options.requireRuntimeFn ?? requireNimiRuntime;
  const runtime = await requireFn({
    feature: options.feature ?? 'AI Fediverse Studio',
    slotId: SLOT_FEDIVERSE_COPILOT,
    signal: options.signal,
  });

  if (isNimiConnectionRequiredResult(runtime) || !runtime.ok) {
    return { status: 'connection-required' };
  }

  const { scope } = runtime;
  if (options.signal?.aborted || scope.signal.aborted) {
    return { status: 'canceled', text: '' };
  }

  let fullText = '';
  let aborted = false;

  const stream = await scope.client.ai.text.streamTurn({
    selection: { slotId: SLOT_FEDIVERSE_COPILOT },
    messages: options.messages,
    temperature: options.temperature ?? 0.65,
    maxTokens: options.maxTokens ?? DEFAULT_COPILOT_MAX_TOKENS,
  });

  const cancelStream = () => {
    aborted = true;
    void stream.cancel().catch(() => {});
  };

  options.signal?.addEventListener('abort', cancelStream, { once: true });
  scope.signal.addEventListener('abort', cancelStream, { once: true });

  try {
    for await (const event of stream as AsyncIterable<NimiLocalAppTextTurnEvent>) {
      if (aborted || options.signal?.aborted || scope.signal.aborted) {
        return { status: 'canceled', text: fullText };
      }
      if (event.type === 'delta' && event.text) {
        fullText += event.text;
        options.onDelta(event.text, fullText);
      } else if (event.type === 'failed') {
        const hint = event.actionHint ? ` (${event.actionHint})` : '';
        return {
          status: 'failed',
          message: `${event.reasonCode || 'AI Fediverse Studio generation failed'}${hint}`,
          text: fullText,
        };
      } else if (event.type === 'completed') {
        return { status: 'completed', text: fullText };
      }
    }

    return aborted
      ? { status: 'canceled', text: fullText }
      : { status: 'completed', text: fullText };
  } catch (error) {
    if (aborted || options.signal?.aborted || scope.signal.aborted) {
      return { status: 'canceled', text: fullText };
    }
    return {
      status: 'failed',
      message: error instanceof Error ? error.message : String(error),
      text: fullText,
    };
  } finally {
    options.signal?.removeEventListener('abort', cancelStream);
    scope.signal.removeEventListener('abort', cancelStream);
  }
}

export interface MisskeyLifecycleCallbacks {
  /**
   * Invoked on scope loss (including transient disconnect) ONLY to abort in-flight AI work.
   * Local notes, antennas, clips, and drafts MUST remain intact.
   */
  readonly onAbortInFlightWork: () => void;
  /**
   * Invoked ONLY on explicit sign-out or revocation (`retained === false`), never on transient disconnect.
   */
  readonly onAccountSessionCleared?: () => void;
}

/**
 * Passively attaches lifecycle listeners to the sibling `<nimi-shell>`.
 * Retains all local notes, clips, antennas, and drafts on `nimi:scope-change({ scope: null, retained: true })`.
 */
export function attachPassiveNimiLifecycle(
  callbacks: MisskeyLifecycleCallbacks,
  options: { readonly shell?: NimiShellElement | null } = {},
): () => void {
  let disposed = false;
  let boundShell: NimiShellElement | null = null;

  const onScopeChange = (event: Event) => {
    const detail = (
      event as CustomEvent<{
        scope: unknown | null;
        retained?: boolean;
        reason?: string;
      }>
    ).detail;
    if (!detail || detail.scope === null) {
      callbacks.onAbortInFlightWork();
      if (
        detail?.retained === false &&
        (detail.reason === 'signed-out' || detail.reason === 'revoked')
      ) {
        callbacks.onAccountSessionCleared?.();
      }
    }
  };

  const onDisconnected = (event: Event) => {
    const detail = (
      event as CustomEvent<{ manual?: boolean; retained?: boolean }>
    ).detail;
    callbacks.onAbortInFlightWork();
    if (detail?.retained === false && detail?.manual === true) {
      callbacks.onAccountSessionCleared?.();
    }
  };

  const onRevoked = () => {
    callbacks.onAbortInFlightWork();
    callbacks.onAccountSessionCleared?.();
  };

  const bind = (shell: NimiShellElement) => {
    if (disposed || boundShell) return;
    boundShell = shell;
    shell.addEventListener('nimi:scope-change', onScopeChange);
    shell.addEventListener('nimi:disconnected', onDisconnected);
    shell.addEventListener('nimi:revoked', onRevoked);
  };

  const immediate = options.shell ?? getNimiShell();
  if (immediate) {
    bind(immediate);
  } else if (typeof document !== 'undefined') {
    void waitForNimiShell({ timeoutMs: 8000 })
      .then((shell) => bind(shell))
      .catch(() => {
        // Standalone offline or test environment without shell upgrade.
      });
  }

  return () => {
    disposed = true;
    if (boundShell) {
      boundShell.removeEventListener('nimi:scope-change', onScopeChange);
      boundShell.removeEventListener('nimi:disconnected', onDisconnected);
      boundShell.removeEventListener('nimi:revoked', onRevoked);
      boundShell = null;
    }
  };
}
