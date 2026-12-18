import {
  getNimiShell,
  requireNimiRuntime,
  waitForNimiShell,
  type NimiAppScope,
  type NimiRequireRuntimeOptions,
  type NimiRequireRuntimeResult,
  type NimiShellElement,
} from '@nimiplatform/app-shell';
import type {
  NimiAppIntegrationProvider,
  NimiIntegrationProviderOperation,
} from '@nimiplatform/sdk/app';
import { createNoteRecord, matchesAntenna } from '@/misskey/engine';
import { loadWorkspaceFromStorage, saveWorkspaceToStorage } from '@/misskey/seed';
import {
  normalizeVisibility,
  type MisskeyNote,
  type MisskeyWorkspaceState,
  type NoteStatus,
  type NoteVisibility,
} from '@/misskey/types';

export const MISSKEY_NOTES_INTEGRATION_ID =
  'io.github.nimiplatform.misskey.notes.v1';
export const MISSKEY_NOTES_DISPLAY_NAME =
  'Misskey · Local Fediverse Notes';
export const MISSKEY_NOTES_LIST_OP = 'notes.list';
export const MISSKEY_NOTES_CREATE_DRAFT_OP = 'notes.create_draft';

export interface NotesListInput {
  readonly query?: string;
  readonly tag?: string;
  readonly visibility?: NoteVisibility;
  readonly status?: NoteStatus | 'all';
  readonly antennaId?: string;
  readonly clipId?: string;
  readonly limit?: number;
}

export interface NotesListOutput {
  readonly totalNotes: number;
  readonly totalMatched: number;
  readonly notes: readonly {
    readonly id: string;
    readonly authorHandle: string;
    readonly authorName: string;
    readonly text: string;
    readonly cw: string | null;
    readonly visibility: NoteVisibility;
    readonly status: NoteStatus;
    readonly createdAt: string;
    readonly tags: readonly string[];
    readonly reactionCount: number;
    readonly clipIds: readonly string[];
  }[];
}

export interface NotesCreateDraftInput {
  readonly text: string;
  readonly cw?: string;
  readonly visibility?: NoteVisibility;
  readonly tags?: readonly string[];
  readonly scheduledFor?: string;
}

export interface NotesCreateDraftOutput {
  readonly note: {
    readonly id: string;
    readonly status: NoteStatus;
    readonly text: string;
    readonly cw: string | null;
    readonly visibility: NoteVisibility;
    readonly tags: readonly string[];
    readonly scheduledFor: string | null;
    readonly createdAt: string;
  };
}

export interface MisskeyIntegrationStore {
  readonly readWorkspace: () => MisskeyWorkspaceState;
  readonly appendNote: (note: MisskeyNote) => MisskeyWorkspaceState;
}

const NOTES_LIST_INPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    query: { type: 'string', maxLength: 160 },
    tag: { type: 'string', maxLength: 64 },
    visibility: {
      type: 'string',
      enum: ['public', 'home', 'followers', 'specified'],
    },
    status: {
      type: 'string',
      enum: ['published', 'draft', 'scheduled', 'all'],
    },
    antennaId: { type: 'string', maxLength: 80 },
    clipId: { type: 'string', maxLength: 80 },
    limit: { type: 'integer', minimum: 1, maximum: 100 },
  },
});

const NOTES_LIST_OUTPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    totalNotes: { type: 'integer' },
    totalMatched: { type: 'integer' },
    notes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          authorHandle: { type: 'string' },
          authorName: { type: 'string' },
          text: { type: 'string' },
          cw: { type: ['string', 'null'] },
          visibility: { type: 'string' },
          status: { type: 'string' },
          createdAt: { type: 'string' },
          tags: { type: 'array', items: { type: 'string' } },
          reactionCount: { type: 'integer' },
          clipIds: { type: 'array', items: { type: 'string' } },
        },
        required: [
          'id',
          'authorHandle',
          'authorName',
          'text',
          'cw',
          'visibility',
          'status',
          'createdAt',
          'tags',
          'reactionCount',
          'clipIds',
        ],
      },
    },
  },
  required: ['totalNotes', 'totalMatched', 'notes'],
});

const NOTES_CREATE_DRAFT_INPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  required: ['text'],
  properties: {
    text: { type: 'string', minLength: 1, maxLength: 3000 },
    cw: { type: 'string', maxLength: 140 },
    visibility: {
      type: 'string',
      enum: ['public', 'home', 'followers', 'specified'],
    },
    tags: {
      type: 'array',
      maxItems: 10,
      items: { type: 'string', maxLength: 48 },
    },
    scheduledFor: { type: 'string', maxLength: 64 },
  },
});

const NOTES_CREATE_DRAFT_OUTPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    note: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        status: { type: 'string' },
        text: { type: 'string' },
        cw: { type: ['string', 'null'] },
        visibility: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        scheduledFor: { type: ['string', 'null'] },
        createdAt: { type: 'string' },
      },
      required: [
        'id',
        'status',
        'text',
        'cw',
        'visibility',
        'tags',
        'scheduledFor',
        'createdAt',
      ],
    },
  },
  required: ['note'],
});

export const MISSKEY_NOTES_OPERATIONS: readonly NimiIntegrationProviderOperation[] =
  Object.freeze([
    {
      name: MISSKEY_NOTES_LIST_OP,
      displayName: 'List Misskey local notes',
      description:
        'List local Fediverse notes, drafts, or Antenna/Clip subsets filtered by query, hashtag, visibility, or status.',
      inputSchemaJson: NOTES_LIST_INPUT_SCHEMA,
      outputSchemaJson: NOTES_LIST_OUTPUT_SCHEMA,
      effect: 'read',
      supportsCancel: false,
      retryPolicy: 'none',
    },
    {
      name: MISSKEY_NOTES_CREATE_DRAFT_OP,
      displayName: 'Create Misskey note draft',
      description:
        'Save a new MFM note draft (or scheduled draft) into the local Misskey Scheduled & Drafts queue without publishing automatically.',
      inputSchemaJson: NOTES_CREATE_DRAFT_INPUT_SCHEMA,
      outputSchemaJson: NOTES_CREATE_DRAFT_OUTPUT_SCHEMA,
      effect: 'write',
      supportsCancel: false,
      retryPolicy: 'none',
    },
  ]);

export function selectNotesListSnapshot(
  workspace: MisskeyWorkspaceState,
  input: NotesListInput = {},
): NotesListOutput {
  let matched = [...workspace.notes].sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );

  const requestedStatus = input.status ?? 'published';
  if (requestedStatus !== 'all') {
    matched = matched.filter((note) => note.status === requestedStatus);
  }

  if (input.visibility) {
    matched = matched.filter((note) => note.visibility === input.visibility);
  }

  if (input.antennaId) {
    const antenna = workspace.antennas.find((item) => item.id === input.antennaId);
    matched = antenna ? matched.filter((note) => matchesAntenna(note, antenna)) : [];
  }

  if (input.clipId) {
    matched = matched.filter((note) => note.clipIds.includes(input.clipId!));
  }

  if (input.tag) {
    const cleanTag = input.tag.replace(/^#/, '').trim().toLowerCase();
    matched = matched.filter((note) =>
      note.tags.some((tag) => tag.toLowerCase() === cleanTag),
    );
  }

  if (input.query?.trim()) {
    const needle = input.query.trim().toLowerCase();
    matched = matched.filter((note) => {
      const hay = [
        note.text,
        note.cw ?? '',
        note.author.handle,
        note.author.displayName,
        ...note.tags.map((t) => `#${t}`),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(needle);
    });
  }

  const limit = Math.max(1, Math.min(100, input.limit ?? 50));

  return {
    totalNotes: workspace.notes.length,
    totalMatched: matched.length,
    notes: matched.slice(0, limit).map((note) => ({
      id: note.id,
      authorHandle: note.author.handle,
      authorName: note.author.displayName,
      text: note.text,
      cw: note.cw ?? null,
      visibility: note.visibility,
      status: note.status,
      createdAt: note.createdAt,
      tags: [...note.tags],
      reactionCount: Object.values(note.reactions).reduce((acc, n) => acc + n, 0),
      clipIds: [...note.clipIds],
    })),
  };
}

export function createDraftViaStore(
  store: MisskeyIntegrationStore,
  input: NotesCreateDraftInput,
): NotesCreateDraftOutput {
  const cleanText = input.text.trim();
  if (!cleanText || cleanText.length > 3000) {
    throw new Error('MISSKEY_INVALID_INPUT');
  }

  const workspace = store.readWorkspace();
  const scheduledFor =
    typeof input.scheduledFor === 'string' &&
    input.scheduledFor.trim() &&
    !Number.isNaN(Date.parse(input.scheduledFor.trim()))
      ? new Date(Date.parse(input.scheduledFor.trim())).toISOString()
      : undefined;

  const status: NoteStatus = scheduledFor ? 'scheduled' : 'draft';
  const created = createNoteRecord({
    author: {
      handle: workspace.profile.handle,
      displayName: workspace.profile.displayName,
      avatarEmoji: workspace.profile.avatarEmoji,
      avatarBg: workspace.profile.avatarBg,
      host: workspace.profile.host,
      isLocal: true,
    },
    text: cleanText,
    cw: input.cw,
    visibility: normalizeVisibility(input.visibility),
    status,
    scheduledFor,
    tags: input.tags,
  });

  store.appendNote(created);

  return {
    note: {
      id: created.id,
      status: created.status,
      text: created.text,
      cw: created.cw ?? null,
      visibility: created.visibility,
      tags: [...created.tags],
      scheduledFor: created.scheduledFor ?? null,
      createdAt: created.createdAt,
    },
  };
}

export function dispatchMisskeyNotesOperation(
  store: MisskeyIntegrationStore,
  operation: string,
  inputJson: string,
): unknown {
  let parsed: unknown = {};
  if (inputJson && inputJson.trim()) {
    try {
      parsed = JSON.parse(inputJson);
    } catch {
      throw new Error('MISSKEY_INVALID_INPUT');
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('MISSKEY_INVALID_INPUT');
  }
  const obj = parsed as Record<string, unknown>;

  if (operation === MISSKEY_NOTES_LIST_OP) {
    const rawStatus = obj.status;
    const status =
      rawStatus === 'published' ||
      rawStatus === 'draft' ||
      rawStatus === 'scheduled' ||
      rawStatus === 'all'
        ? rawStatus
        : undefined;
    const rawVis = obj.visibility;
    const visibility =
      rawVis === 'public' ||
      rawVis === 'home' ||
      rawVis === 'followers' ||
      rawVis === 'specified'
        ? rawVis
        : undefined;

    return selectNotesListSnapshot(store.readWorkspace(), {
      query: typeof obj.query === 'string' ? obj.query : undefined,
      tag: typeof obj.tag === 'string' ? obj.tag : undefined,
      visibility,
      status,
      antennaId: typeof obj.antennaId === 'string' ? obj.antennaId : undefined,
      clipId: typeof obj.clipId === 'string' ? obj.clipId : undefined,
      limit:
        typeof obj.limit === 'number' && Number.isInteger(obj.limit)
          ? obj.limit
          : undefined,
    });
  }

  if (operation === MISSKEY_NOTES_CREATE_DRAFT_OP) {
    if (typeof obj.text !== 'string' || !obj.text.trim()) {
      throw new Error('MISSKEY_INVALID_INPUT');
    }
    return createDraftViaStore(store, {
      text: obj.text,
      cw: typeof obj.cw === 'string' ? obj.cw : undefined,
      visibility:
        typeof obj.visibility === 'string'
          ? normalizeVisibility(obj.visibility)
          : undefined,
      tags: Array.isArray(obj.tags) ? obj.tags.map(String) : undefined,
      scheduledFor:
        typeof obj.scheduledFor === 'string' ? obj.scheduledFor : undefined,
    });
  }

  throw new Error('MISSKEY_UNSUPPORTED_OPERATION');
}

export async function serveMisskeyIntegrationScope(
  provider: NimiAppIntegrationProvider,
  store: MisskeyIntegrationStore,
  signal: AbortSignal,
): Promise<void> {
  const target = await provider.registerProvider({
    integrationId: MISSKEY_NOTES_INTEGRATION_ID,
    displayName: MISSKEY_NOTES_DISPLAY_NAME,
    skill:
      'List local Misskey Fediverse notes, drafts, Antenna streams, and Clips, or create new MFM note drafts in Scheduled & Drafts.',
    operations: [...MISSKEY_NOTES_OPERATIONS],
  });

  try {
    while (!signal.aborted) {
      let batch;
      try {
        batch = await provider.pollProvider({ waitMs: 25000 });
      } catch {
        if (signal.aborted) break;
        await new Promise((resolve) => setTimeout(resolve, 1500));
        continue;
      }

      for (const call of batch.calls) {
        if (signal.aborted) return;
        let resultJson = '';
        let errorCode = '';
        try {
          if (call.targetRef !== target.targetRef) {
            throw new Error('MISSKEY_TARGET_MISMATCH');
          }
          const payload = dispatchMisskeyNotesOperation(
            store,
            call.operation,
            call.inputJson,
          );
          resultJson = JSON.stringify(payload);
        } catch (cause) {
          resultJson = '';
          errorCode =
            cause instanceof Error && /^MISSKEY_[A-Z_]+$/.test(cause.message)
              ? cause.message
              : 'MISSKEY_OPERATION_FAILED';
        }
        if (!signal.aborted) {
          await provider
            .completeProvider({
              callId: call.callId,
              resultJson,
              errorCode,
            })
            .catch(() => undefined);
        }
      }
    }
  } finally {
    await provider
      .unregisterProvider({ targetRef: target.targetRef })
      .catch(() => undefined);
  }
}

/**
 * Resolves the integration provider directly from `scope.client.integration`
 * without importing runtime code from `@nimiplatform/sdk`.
 */
export function resolveIntegrationProviderFromScope(
  scope: NimiAppScope,
): NimiAppIntegrationProvider | null {
  const candidate = (
    scope.client as { integration?: Partial<NimiAppIntegrationProvider> }
  ).integration;
  if (
    candidate &&
    typeof candidate.registerProvider === 'function' &&
    typeof candidate.unregisterProvider === 'function' &&
    typeof candidate.pollProvider === 'function' &&
    typeof candidate.completeProvider === 'function'
  ) {
    return candidate as NimiAppIntegrationProvider;
  }
  return null;
}

/**
 * Optional on-demand runtime helper for integration operations.
 * Intentionally omits `action` when calling `requireNimiRuntime` per Nimi integration rules.
 */
export async function requestMisskeyIntegrationRuntime(
  options: {
    readonly feature?: string;
    readonly silent?: boolean;
    readonly signal?: AbortSignal;
    readonly requireRuntimeFn?: (
      opts?: NimiRequireRuntimeOptions,
    ) => Promise<NimiRequireRuntimeResult>;
  } = {},
): Promise<NimiRequireRuntimeResult> {
  const requireFn = options.requireRuntimeFn ?? requireNimiRuntime;
  return requireFn({
    feature: options.feature ?? 'Misskey Notes Integration',
    silent: options.silent,
    signal: options.signal,
  });
}

function createDefaultStorageStore(): MisskeyIntegrationStore {
  return {
    readWorkspace: () => loadWorkspaceFromStorage(),
    appendNote: (note) => {
      const current = loadWorkspaceFromStorage();
      const next: MisskeyWorkspaceState = {
        ...current,
        notes: [note, ...current.notes],
      };
      saveWorkspaceToStorage(next);
      return next;
    },
  };
}

/**
 * Passively attaches to `<nimi-shell>` and serves `io.github.nimiplatform.misskey.notes.v1`
 * whenever a connected Runtime scope exposes `scope.client.integration`.
 */
export function attachMisskeyIntegrationProvider(
  options: {
    readonly shell?: NimiShellElement | null;
    readonly store?: MisskeyIntegrationStore;
  } = {},
): () => void {
  const store = options.store ?? createDefaultStorageStore();

  let disposed = false;
  let activeController: AbortController | null = null;
  let activeScopeRef: NimiAppScope | null = null;
  let boundShell: NimiShellElement | null = null;

  const stopCurrent = (): void => {
    activeController?.abort();
    activeController = null;
    activeScopeRef = null;
  };

  const startForScope = (scope: NimiAppScope | null | undefined): void => {
    if (disposed) return;
    if (!scope || scope.signal.aborted) {
      stopCurrent();
      return;
    }
    if (activeScopeRef === scope) return;
    stopCurrent();

    const provider = resolveIntegrationProviderFromScope(scope);
    if (!provider) return;

    const controller = new AbortController();
    activeController = controller;
    activeScopeRef = scope;

    const onScopeAbort = () => controller.abort();
    scope.signal.addEventListener('abort', onScopeAbort, { once: true });

    void serveMisskeyIntegrationScope(provider, store, controller.signal)
      .catch(() => {
        // Provider unavailable or integration.provide not active on this session.
      })
      .finally(() => {
        scope.signal.removeEventListener('abort', onScopeAbort);
        if (activeController === controller) {
          activeController = null;
          activeScopeRef = null;
        }
      });
  };

  const onScopeChange = (event: Event): void => {
    const detail = (event as CustomEvent<{ scope?: NimiAppScope | null }>).detail;
    startForScope(detail?.scope ?? null);
  };

  const onDisconnected = (): void => {
    stopCurrent();
  };

  const onRevoked = (): void => {
    stopCurrent();
  };

  const bind = (shell: NimiShellElement): void => {
    if (disposed || boundShell === shell) return;
    boundShell = shell;
    shell.addEventListener('nimi:scope-change', onScopeChange);
    shell.addEventListener('nimi:disconnected', onDisconnected);
    shell.addEventListener('nimi:revoked', onRevoked);
    startForScope(shell.scope);
  };

  const immediate = options.shell ?? getNimiShell();
  if (immediate) {
    bind(immediate);
  } else if (typeof document !== 'undefined') {
    void waitForNimiShell({ timeoutMs: 15_000 })
      .then((shell) => bind(shell))
      .catch(() => undefined);
  }

  return () => {
    disposed = true;
    stopCurrent();
    if (boundShell) {
      boundShell.removeEventListener('nimi:scope-change', onScopeChange);
      boundShell.removeEventListener('nimi:disconnected', onDisconnected);
      boundShell.removeEventListener('nimi:revoked', onRevoked);
      boundShell = null;
    }
  };
}
