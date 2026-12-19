import type {
  NimiLocalAppTextMessage,
  NimiLocalAppTextTurnEvent,
  NimiLocalAppTextTurnInput,
} from '@nimiplatform/sdk/app';
import {
  formatUserHandle,
  type MisskeyNote,
  type MisskeyNoteVisibility,
} from '@/api/misskey-client';
import { stripMfmToPlainText } from '@/misskey/mfm';
import {
  isNimiConnectionRequiredResult,
  registerActiveNimiOperation,
  requireNimiRuntime,
  type NimiRequireRuntimeBlockedResult,
  type RequireRuntimeFn,
} from './runtime';

export const FEDIVERSE_COPILOT_SLOT_ID = 'composer';
export const COPILOT_MAX_TOKENS = 1024;

export type CopilotMode = 'digest' | 'thread' | 'draft';

export interface CopilotNoteRecord {
  readonly id: string;
  readonly handle: string;
  readonly displayName: string;
  readonly createdAt: string;
  readonly visibility: MisskeyNoteVisibility;
  readonly cw: string | null;
  readonly text: string;
  readonly reactionCount: number;
  readonly repliesCount: number;
  readonly renoteCount: number;
  readonly replyContext: string | null;
}

export interface FediverseCopilotContext {
  readonly instanceName: string;
  readonly maxNoteTextLength: number;
  readonly activeFeedLabel: string;
  readonly currentUsername: string | null;
  readonly noteCount: number;
  readonly notes: readonly CopilotNoteRecord[];
  readonly focusedNote: CopilotNoteRecord | null;
}

export interface SuggestedNoteDraft {
  readonly text: string;
  readonly cw: string | null;
  readonly visibility: MisskeyNoteVisibility;
  readonly replyId: string | null;
}

export type FediverseCopilotOutcome =
  | {
      readonly status: 'completed';
      readonly text: string;
      readonly context: FediverseCopilotContext;
      readonly suggestedDraft: SuggestedNoteDraft | null;
    }
  | { readonly status: 'cancelled'; readonly partialText: string }
  | {
      readonly status: 'connection-required';
      readonly blocked: NimiRequireRuntimeBlockedResult;
    }
  | {
      readonly status: 'failed';
      readonly message: string;
      readonly partialText: string;
    };

export const DEFAULT_COPILOT_PROMPTS: Readonly<Record<CopilotMode, string>> = {
  digest:
    'Summarize the key themes, notable updates, and active discussions across these timeline notes.',
  thread:
    'Summarize the focused note and surrounding context with key takeaways and open questions.',
  draft:
    'Draft a clear, engaging Misskey note (or reply if a note is focused) respecting this instance character limit.',
};

const VALID_VISIBILITIES = new Set<MisskeyNoteVisibility>([
  'public',
  'home',
  'followers',
  'specified',
]);

function summarizeNoteForPrompt(note: MisskeyNote): CopilotNoteRecord {
  const effective = note.renote && !note.text ? note.renote : note;
  const plainText = effective.text ? stripMfmToPlainText(effective.text).slice(0, 420) : '';
  const totalReactions = Object.values(effective.reactions ?? {}).reduce(
    (acc, count) => acc + (typeof count === 'number' && Number.isFinite(count) ? count : 0),
    0,
  );
  const replyParent = effective.reply
    ? `${formatUserHandle(effective.reply.user)}: ${stripMfmToPlainText(
        effective.reply.text ?? '',
      ).slice(0, 180)}`
    : null;

  return {
    id: effective.id,
    handle: formatUserHandle(effective.user),
    displayName: effective.user.name?.trim() || effective.user.username,
    createdAt: effective.createdAt.slice(0, 16),
    visibility: effective.visibility,
    cw: effective.cw?.trim().slice(0, 120) || null,
    text: plainText || '(media or empty note)',
    reactionCount: totalReactions,
    repliesCount: effective.repliesCount ?? 0,
    renoteCount: effective.renoteCount ?? 0,
    replyContext: replyParent,
  };
}

/**
 * Builds grounded prompt context exclusively from live Misskey notes returned by the
 * connected server. Never includes API tokens or raw credentials.
 */
export function buildFediverseCopilotContext(options: {
  readonly notes: readonly MisskeyNote[];
  readonly focusedNote?: MisskeyNote | null;
  readonly instanceName?: string | null;
  readonly maxNoteTextLength: number;
  readonly activeFeedLabel: string;
  readonly currentUsername?: string | null;
  readonly maxNotes?: number;
}): FediverseCopilotContext {
  const maxNotes = options.maxNotes ?? 20;
  const normalizedMaxLen =
    Number.isFinite(options.maxNoteTextLength) && options.maxNoteTextLength >= 100
      ? Math.trunc(options.maxNoteTextLength)
      : 3000;

  return {
    instanceName: options.instanceName?.trim() || 'Connected Misskey Instance',
    maxNoteTextLength: normalizedMaxLen,
    activeFeedLabel: options.activeFeedLabel,
    currentUsername: options.currentUsername?.trim() || null,
    noteCount: options.notes.length,
    notes: options.notes.slice(0, maxNotes).map(summarizeNoteForPrompt),
    focusedNote: options.focusedNote ? summarizeNoteForPrompt(options.focusedNote) : null,
  };
}

export function buildFediverseCopilotMessages(options: {
  readonly mode: CopilotMode;
  readonly context: FediverseCopilotContext;
  readonly userPrompt?: string;
}): readonly NimiLocalAppTextMessage[] {
  const prompt =
    options.userPrompt?.trim().slice(0, 600) || DEFAULT_COPILOT_PROMPTS[options.mode];

  const noteLines = options.context.notes
    .map((n) => {
      const cwPart = n.cw ? ` [CW: ${n.cw}]` : '';
      const replyPart = n.replyContext ? ` (replying to ${n.replyContext})` : '';
      return `- [${n.createdAt}] ${n.displayName} (${n.handle})${cwPart}${replyPart}: ${n.text} [reactions:${n.reactionCount}, replies:${n.repliesCount}, renotes:${n.renoteCount}]`;
    })
    .join('\n');

  const focusedBlock = options.context.focusedNote
    ? [
        `Focused Note (${options.context.focusedNote.id}):`,
        `${options.context.focusedNote.displayName} (${options.context.focusedNote.handle}) at ${options.context.focusedNote.createdAt}`,
        options.context.focusedNote.cw ? `CW: ${options.context.focusedNote.cw}` : null,
        options.context.focusedNote.replyContext
          ? `In reply to: ${options.context.focusedNote.replyContext}`
          : null,
        `Text: ${options.context.focusedNote.text}`,
      ]
        .filter(Boolean)
        .join('\n')
    : null;

  const modeInstructions: Record<CopilotMode, string> = {
    digest:
      'Produce a concise, structured Timeline Catch-Up Digest grouped by theme. Cite actual @handles from the notes provided. Do not invent notes, accounts, or links not present in the context.',
    thread:
      'Provide a clear Thread Summary of the focused note (or the main conversation in the supplied notes): summarize the core point, notable context/replies, and 1-2 thoughtful follow-up angles.',
    draft: [
      `Draft a ready-to-review Misskey note (or reply to the focused note if one is selected).`,
      `STRICT CHARACTER LIMIT: The note text MUST NOT exceed ${options.context.maxNoteTextLength} characters.`,
      'This draft will only populate the user composer for explicit review — it is never auto-published.',
      'Include ONE compact JSON block wrapped in ```json ... ``` using this exact schema so the user can load it directly into the composer:',
      '{"text":"Your drafted note text here (optional MFM allowed)","cw":null,"visibility":"public"}',
      'Visibility must be one of: "public", "home", "followers", "specified". Set "cw" to null unless a content warning is genuinely helpful.',
    ].join('\n'),
  };

  const systemText = [
    `You are Misskey Fediverse Copilot assisting a user on "${options.context.instanceName}" (maxNoteTextLength: ${options.context.maxNoteTextLength}).`,
    'Ground every response strictly in the live Misskey timeline notes provided below.',
    modeInstructions[options.mode],
  ].join('\n');

  const userText = [
    `Request: ${prompt}`,
    `Connected Instance: ${options.context.instanceName} (maxNoteTextLength: ${options.context.maxNoteTextLength})`,
    options.context.currentUsername ? `Signed-in Account: @${options.context.currentUsername}` : null,
    `Active Feed: ${options.context.activeFeedLabel}`,
    focusedBlock,
    `Loaded Notes (${options.context.notes.length} of ${options.context.noteCount}):`,
    noteLines || '(No notes loaded in the current view)',
  ]
    .filter(Boolean)
    .join('\n\n');

  return [
    { role: 'system', text: systemText },
    { role: 'user', text: userText },
  ];
}

export function parseSuggestedDraftFromCopilotOutput(
  outputText: string,
  maxNoteTextLength: number,
  replyId: string | null = null,
): SuggestedNoteDraft | null {
  const limit =
    Number.isFinite(maxNoteTextLength) && maxNoteTextLength >= 100
      ? Math.trunc(maxNoteTextLength)
      : 3000;

  const fenced = /```(?:json)?\s*([\s\S]*?)```/iu.exec(outputText);
  if (fenced?.[1]) {
    try {
      const parsed = JSON.parse(fenced[1].trim()) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const obj = parsed as Record<string, unknown>;
        if (typeof obj.text === 'string' && obj.text.trim()) {
          const visibility: MisskeyNoteVisibility =
            typeof obj.visibility === 'string' &&
            VALID_VISIBILITIES.has(obj.visibility as MisskeyNoteVisibility)
              ? (obj.visibility as MisskeyNoteVisibility)
              : 'public';
          const cw =
            typeof obj.cw === 'string' && obj.cw.trim() ? obj.cw.trim().slice(0, 512) : null;
          return {
            text: obj.text.trim().slice(0, limit),
            cw,
            visibility,
            replyId,
          };
        }
      }
    } catch {
      // Fall through to plain-text fallback
    }
  }

  const trimmed = outputText.trim();
  if (!trimmed) {
    return null;
  }
  return {
    text: trimmed.slice(0, limit),
    cw: null,
    visibility: 'public',
    replyId,
  };
}

export async function runFediverseCopilot(options: {
  readonly mode: CopilotMode;
  readonly notes: readonly MisskeyNote[];
  readonly focusedNote?: MisskeyNote | null;
  readonly instanceName?: string | null;
  readonly maxNoteTextLength: number;
  readonly activeFeedLabel: string;
  readonly currentUsername?: string | null;
  readonly userPrompt?: string;
  readonly signal?: AbortSignal;
  readonly onDelta?: (delta: string, accumulated: string) => void;
  readonly requireRuntimeFn?: RequireRuntimeFn;
}): Promise<FediverseCopilotOutcome> {
  const context = buildFediverseCopilotContext({
    notes: options.notes,
    focusedNote: options.focusedNote,
    instanceName: options.instanceName,
    maxNoteTextLength: options.maxNoteTextLength,
    activeFeedLabel: options.activeFeedLabel,
    currentUsername: options.currentUsername,
  });

  const messages = buildFediverseCopilotMessages({
    mode: options.mode,
    context,
    userPrompt: options.userPrompt,
  });

  const requireFn = options.requireRuntimeFn ?? requireNimiRuntime;
  const runtime = await requireFn({
    feature: 'Fediverse Copilot',
    slotId: FEDIVERSE_COPILOT_SLOT_ID,
    ...(options.signal ? { signal: options.signal } : {}),
  });

  if (isNimiConnectionRequiredResult(runtime) || !runtime.ok) {
    return { status: 'connection-required', blocked: runtime };
  }

  const { scope } = runtime;
  if (scope.signal.aborted || options.signal?.aborted) {
    return { status: 'cancelled', partialText: '' };
  }

  let cancelled = false;
  let cancelStreamFn: (() => Promise<void>) | null = null;
  const triggerCancel = () => {
    if (cancelled) return;
    cancelled = true;
    void cancelStreamFn?.().catch(() => undefined);
  };

  const unregister = registerActiveNimiOperation(triggerCancel);
  options.signal?.addEventListener('abort', triggerCancel, { once: true });
  scope.signal.addEventListener('abort', triggerCancel, { once: true });

  let accumulated = '';
  try {
    const turnInput: NimiLocalAppTextTurnInput = {
      selection: { slotId: FEDIVERSE_COPILOT_SLOT_ID },
      messages: [...messages],
      maxTokens: COPILOT_MAX_TOKENS,
      temperature: options.mode === 'draft' ? 0.55 : 0.35,
    };

    const stream = await scope.client.ai.text.streamTurn(turnInput);
    cancelStreamFn = () => stream.cancel();

    if (cancelled || scope.signal.aborted || options.signal?.aborted) {
      await stream.cancel().catch(() => undefined);
      return { status: 'cancelled', partialText: accumulated };
    }

    for await (const event of stream as AsyncIterable<NimiLocalAppTextTurnEvent>) {
      if (cancelled || scope.signal.aborted || options.signal?.aborted) {
        await stream.cancel().catch(() => undefined);
        return { status: 'cancelled', partialText: accumulated };
      }

      if (event.type === 'delta' && event.text) {
        accumulated += event.text;
        options.onDelta?.(event.text, accumulated);
      } else if (event.type === 'failed') {
        const hint = event.actionHint ? ` (${event.actionHint})` : '';
        return {
          status: 'failed',
          message: `${event.reasonCode || 'Fediverse Copilot generation failed'}${hint}`,
          partialText: accumulated,
        };
      } else if (event.type === 'completed') {
        const trimmed = accumulated.trim();
        if (!trimmed) {
          return {
            status: 'failed',
            message: 'Model returned an empty response. Check the composer model in Nimi Center and try again.',
            partialText: '',
          };
        }
        return {
          status: 'completed',
          text: trimmed,
          context,
          suggestedDraft:
            options.mode === 'draft'
              ? parseSuggestedDraftFromCopilotOutput(
                  trimmed,
                  context.maxNoteTextLength,
                  context.focusedNote?.id ?? null,
                )
              : null,
        };
      }
    }

    if (cancelled) {
      return { status: 'cancelled', partialText: accumulated };
    }

    const trimmed = accumulated.trim();
    if (!trimmed) {
      return {
        status: 'failed',
        message: 'Model finished without returning text.',
        partialText: '',
      };
    }

    return {
      status: 'completed',
      text: trimmed,
      context,
      suggestedDraft:
        options.mode === 'draft'
          ? parseSuggestedDraftFromCopilotOutput(
              trimmed,
              context.maxNoteTextLength,
              context.focusedNote?.id ?? null,
            )
          : null,
    };
  } catch (cause) {
    if (cancelled || scope.signal.aborted || options.signal?.aborted) {
      return { status: 'cancelled', partialText: accumulated };
    }
    return {
      status: 'failed',
      message: cause instanceof Error ? cause.message : String(cause),
      partialText: accumulated,
    };
  } finally {
    unregister();
    options.signal?.removeEventListener('abort', triggerCancel);
    scope.signal.removeEventListener('abort', triggerCancel);
  }
}
