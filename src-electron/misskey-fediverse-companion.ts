import type { NimiElectronAppBusinessServices } from '@nimiplatform/kit/shell/electron/main';
import type { NimiIntegrationProviderCall } from '@nimiplatform/sdk/app';
import {
  encodeMisskeyProxyBaseUrl,
  handleMisskeyProxyRequest,
  INTERNAL_MISSKEY_COMPANION_ORIGIN,
  MISSKEY_CONNECTION_ID_HEADER,
  type MisskeyConnectionStore,
  type MisskeyDraftStore,
  type MisskeyNoteVisibility,
  type MisskeyServerOriginAllowlist,
} from './misskey-proxy.js';

export type MisskeyFediverseIntegrationClient = Pick<
  NimiElectronAppBusinessServices['integration'],
  'registerProvider' | 'pollProvider' | 'completeProvider' | 'unregisterProvider'
>;

export const MISSKEY_FEDIVERSE_INTEGRATION_ID = 'io.github.nimiplatform.misskey.fediverse.v1';
export const MISSKEY_FEDIVERSE_INTEGRATION_DISPLAY_NAME =
  'Misskey · Connected Fediverse Instance';

export const FEDIVERSE_LIST_TIMELINE_OP = 'fediverse.list_timeline';
export const FEDIVERSE_SEARCH_NOTES_OP = 'fediverse.search_notes';
export const FEDIVERSE_CREATE_DRAFT_OP = 'fediverse.create_draft';

export interface MisskeyIntegrationNoteSummary {
  readonly id: string;
  readonly createdAt: string;
  readonly text: string | null;
  readonly cw: string | null;
  readonly visibility: string;
  readonly author: {
    readonly id: string;
    readonly username: string;
    readonly name: string | null;
    readonly host: string | null;
  };
  readonly renoteCount: number;
  readonly repliesCount: number;
  readonly reactions: Readonly<Record<string, number>>;
  readonly tags: readonly string[];
  readonly uri: string | null;
  readonly url: string | null;
}

export const MISSKEY_FEDIVERSE_OPERATIONS = [
  {
    name: FEDIVERSE_LIST_TIMELINE_OP,
    displayName: 'List Misskey timeline notes',
    description:
      'Reads live notes from your connected Misskey instance Home (/api/notes/timeline) or Local (/api/notes/local-timeline) timeline. Never exposes API tokens.',
    effect: 'read' as const,
    supportsCancel: false,
    retryPolicy: 'none' as const,
    inputSchemaJson: JSON.stringify({
      type: 'object',
      properties: {
        timeline: { type: 'string', enum: ['home', 'local'] },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
        untilId: { type: 'string', minLength: 1, maxLength: 128 },
      },
      required: [],
      additionalProperties: false,
    }),
    outputSchemaJson: JSON.stringify({ type: 'object' }),
  },
  {
    name: FEDIVERSE_SEARCH_NOTES_OP,
    displayName: 'Search Misskey notes',
    description:
      'Searches notes live on your connected Misskey instance via POST /api/notes/search. Never exposes API tokens.',
    effect: 'read' as const,
    supportsCancel: false,
    retryPolicy: 'none' as const,
    inputSchemaJson: JSON.stringify({
      type: 'object',
      properties: {
        query: { type: 'string', minLength: 1, maxLength: 200 },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
        offset: { type: 'integer', minimum: 0, maximum: 500 },
        host: { type: 'string', minLength: 1, maxLength: 160 },
      },
      required: ['query'],
      additionalProperties: false,
    }),
    outputSchemaJson: JSON.stringify({ type: 'object' }),
  },
  {
    name: FEDIVERSE_CREATE_DRAFT_OP,
    displayName: 'Stage a local Misskey note draft',
    description:
      'Stages a local note draft in companion storage (respecting the connected instance maxNoteTextLength) for explicit user review in Misskey Companion without auto-publishing to the Fediverse.',
    effect: 'write' as const,
    supportsCancel: false,
    retryPolicy: 'none' as const,
    inputSchemaJson: JSON.stringify({
      type: 'object',
      properties: {
        text: { type: 'string', minLength: 1, maxLength: 50000 },
        cw: { type: 'string', maxLength: 512 },
        visibility: { type: 'string', enum: ['public', 'home', 'followers', 'specified'] },
        localOnly: { type: 'boolean' },
        replyId: { type: 'string', minLength: 1, maxLength: 128 },
      },
      required: ['text'],
      additionalProperties: false,
    }),
    outputSchemaJson: JSON.stringify({ type: 'object' }),
  },
] as const;

export type MisskeyFediverseOperationName =
  (typeof MISSKEY_FEDIVERSE_OPERATIONS)[number]['name'];

const OPERATION_NAMES = new Set<string>(MISSKEY_FEDIVERSE_OPERATIONS.map((op) => op.name));
const ALLOWED_TIMELINES = new Set(['home', 'local']);
const ALLOWED_VISIBILITIES = new Set<MisskeyNoteVisibility>([
  'public',
  'home',
  'followers',
  'specified',
]);

function asNonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function asFiniteInt(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
}

function parseJsonObjectInput(rawInputJson: string): Record<string, unknown> {
  const trimmed = rawInputJson.trim();
  if (!trimmed) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error('MISSKEY_INVALID_INPUT');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('MISSKEY_INVALID_INPUT');
  }
  return parsed as Record<string, unknown>;
}

function assertOnlyAllowedKeys(
  input: Record<string, unknown>,
  allowed: readonly string[],
): void {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(input)) {
    if (!allowedSet.has(key)) {
      throw new Error('MISSKEY_INVALID_INPUT');
    }
  }
}

function sanitizeNoteSummary(raw: unknown): MisskeyIntegrationNoteSummary | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const id = asNonEmptyString(obj.id);
  if (!id) {
    return null;
  }
  const rawUser =
    obj.user && typeof obj.user === 'object' && !Array.isArray(obj.user)
      ? (obj.user as Record<string, unknown>)
      : {};

  const reactions: Record<string, number> = {};
  if (obj.reactions && typeof obj.reactions === 'object' && !Array.isArray(obj.reactions)) {
    for (const [emoji, count] of Object.entries(obj.reactions as Record<string, unknown>)) {
      if (typeof count === 'number' && Number.isFinite(count) && count > 0) {
        reactions[emoji] = Math.trunc(count);
      }
    }
  }

  const tags = Array.isArray(obj.tags)
    ? obj.tags.filter((tag): tag is string => typeof tag === 'string' && tag.trim().length > 0)
    : [];

  return {
    id,
    createdAt: asNonEmptyString(obj.createdAt) ?? '',
    text: typeof obj.text === 'string' ? obj.text : null,
    cw: typeof obj.cw === 'string' && obj.cw.trim() ? obj.cw : null,
    visibility: asNonEmptyString(obj.visibility) ?? 'public',
    author: {
      id: asNonEmptyString(rawUser.id) ?? asNonEmptyString(obj.userId) ?? '',
      username: asNonEmptyString(rawUser.username) ?? 'unknown',
      name: asNonEmptyString(rawUser.name),
      host: asNonEmptyString(rawUser.host),
    },
    renoteCount: asFiniteInt(obj.renoteCount),
    repliesCount: asFiniteInt(obj.repliesCount),
    reactions,
    tags,
    uri: asNonEmptyString(obj.uri),
    url: asNonEmptyString(obj.url),
  };
}

export class MisskeyFediverseCompanion {
  private readonly lifetime = new AbortController();
  private target?: string;
  private readonly active = new Map<string, AbortController>();

  constructor(
    private readonly integration: MisskeyFediverseIntegrationClient,
    private readonly connectionStore: MisskeyConnectionStore,
    private readonly allowlist: MisskeyServerOriginAllowlist,
    private readonly draftStore: MisskeyDraftStore,
    private readonly fetchImpl?: typeof fetch,
  ) {}

  getTargetRef(): string | undefined {
    return this.target;
  }

  async serve(): Promise<void> {
    const registration = await this.integration.registerProvider({
      integrationId: MISSKEY_FEDIVERSE_INTEGRATION_ID,
      displayName: MISSKEY_FEDIVERSE_INTEGRATION_DISPLAY_NAME,
      operations: [...MISSKEY_FEDIVERSE_OPERATIONS],
      skill:
        'Read live Home/Local timelines, search notes on the user-connected Misskey instance, and stage local note drafts for explicit user review without exposing API tokens or auto-publishing. Home grants each operation individually.',
    });
    this.target = registration.targetRef;

    try {
      while (!this.lifetime.signal.aborted) {
        const batch = await this.integration.pollProvider({ waitMs: 25_000 });
        if (this.lifetime.signal.aborted) {
          break;
        }
        for (const canceledCallId of batch.canceledCallIds) {
          this.active.get(canceledCallId)?.abort();
        }
        for (const call of batch.calls) {
          void this.handleCall(call).catch(() => {
            // Invalidated sessions cannot deliver completions.
          });
        }
      }
    } finally {
      this.stop();
      if (this.target) {
        try {
          await this.integration.unregisterProvider({ targetRef: this.target });
        } catch {
          // Ignore unregister failure after session invalidation or shutdown.
        }
      }
    }
  }

  stop(): void {
    this.lifetime.abort();
    for (const controller of this.active.values()) {
      controller.abort();
    }
  }

  async executeOperation(
    operation: MisskeyFediverseOperationName,
    rawInputJson: string,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const input = parseJsonObjectInput(rawInputJson);
    signal.throwIfAborted();

    const connection = this.connectionStore.get();
    if (!connection) {
      throw new Error('MISSKEY_NOT_CONNECTED');
    }
    if (!this.allowlist.isAllowed(connection.serverOrigin)) {
      throw new Error('MISSKEY_NOT_CONNECTED');
    }

    const proxyBase = encodeMisskeyProxyBaseUrl(
      connection.serverUrl,
      INTERNAL_MISSKEY_COMPANION_ORIGIN,
    );

    const callProxyPost = async (
      apiPath: string,
      payload: Record<string, unknown>,
    ): Promise<Response> => {
      const req = new Request(`${proxyBase}${apiPath}`, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          [MISSKEY_CONNECTION_ID_HEADER]: connection.connectionId,
        },
        body: JSON.stringify(payload),
      });
      return handleMisskeyProxyRequest(req, {
        allowlist: this.allowlist,
        fetchImpl: this.fetchImpl,
        getApiTokenForOrigin: (origin, connectionId) =>
          this.connectionStore.getApiTokenForOrigin(origin, connectionId),
        getActiveConnectionId: () => this.connectionStore.getActiveConnectionId(),
        getActiveServerBasePath: (origin) => this.connectionStore.getBasePathnameForOrigin(origin),
        rendererOrigin: INTERNAL_MISSKEY_COMPANION_ORIGIN,
        signal,
        timeoutMs: 20_000,
      });
    };

    switch (operation) {
      case FEDIVERSE_LIST_TIMELINE_OP: {
        assertOnlyAllowedKeys(input, ['timeline', 'limit', 'untilId']);

        let timeline: 'home' | 'local' = 'home';
        if (input.timeline !== undefined) {
          if (typeof input.timeline !== 'string' || !ALLOWED_TIMELINES.has(input.timeline)) {
            throw new Error('MISSKEY_INVALID_INPUT');
          }
          timeline = input.timeline as 'home' | 'local';
        }

        let limit = 20;
        if (input.limit !== undefined) {
          if (
            typeof input.limit !== 'number' ||
            !Number.isSafeInteger(input.limit) ||
            input.limit < 1 ||
            input.limit > 50
          ) {
            throw new Error('MISSKEY_INVALID_INPUT');
          }
          limit = input.limit;
        }

        const body: Record<string, unknown> = { limit };
        if (input.untilId !== undefined) {
          if (
            typeof input.untilId !== 'string' ||
            !input.untilId.trim() ||
            input.untilId.trim().length > 128
          ) {
            throw new Error('MISSKEY_INVALID_INPUT');
          }
          body.untilId = input.untilId.trim();
        }

        const endpoint =
          timeline === 'local' ? '/api/notes/local-timeline' : '/api/notes/timeline';
        const resp = await callProxyPost(endpoint, body);
        if (!resp.ok) {
          throw new Error(`MISSKEY_REQUEST_${resp.status}`);
        }
        const rawList = (await resp.json()) as unknown;
        if (!Array.isArray(rawList)) {
          throw new Error('MISSKEY_UPSTREAM_INVALID');
        }

        const notes = rawList
          .map((item) => sanitizeNoteSummary(item))
          .filter((item): item is MisskeyIntegrationNoteSummary => item !== null)
          .slice(0, limit);

        return {
          serverOrigin: connection.serverOrigin,
          instanceName: connection.instanceName,
          timeline,
          count: notes.length,
          notes,
        };
      }

      case FEDIVERSE_SEARCH_NOTES_OP: {
        assertOnlyAllowedKeys(input, ['query', 'limit', 'offset', 'host']);

        if (typeof input.query !== 'string') {
          throw new Error('MISSKEY_INVALID_INPUT');
        }
        const query = input.query.trim();
        if (!query || query.length > 200) {
          throw new Error('MISSKEY_INVALID_INPUT');
        }

        let limit = 20;
        if (input.limit !== undefined) {
          if (
            typeof input.limit !== 'number' ||
            !Number.isSafeInteger(input.limit) ||
            input.limit < 1 ||
            input.limit > 50
          ) {
            throw new Error('MISSKEY_INVALID_INPUT');
          }
          limit = input.limit;
        }

        let offset = 0;
        if (input.offset !== undefined) {
          if (
            typeof input.offset !== 'number' ||
            !Number.isSafeInteger(input.offset) ||
            input.offset < 0 ||
            input.offset > 500
          ) {
            throw new Error('MISSKEY_INVALID_INPUT');
          }
          offset = input.offset;
        }

        const body: Record<string, unknown> = { query, limit, offset };
        if (input.host !== undefined) {
          if (
            typeof input.host !== 'string' ||
            !input.host.trim() ||
            input.host.trim().length > 160
          ) {
            throw new Error('MISSKEY_INVALID_INPUT');
          }
          body.host = input.host.trim();
        }

        const resp = await callProxyPost('/api/notes/search', body);
        if (!resp.ok) {
          throw new Error(`MISSKEY_REQUEST_${resp.status}`);
        }
        const rawList = (await resp.json()) as unknown;
        if (!Array.isArray(rawList)) {
          throw new Error('MISSKEY_UPSTREAM_INVALID');
        }

        const notes = rawList
          .map((item) => sanitizeNoteSummary(item))
          .filter((item): item is MisskeyIntegrationNoteSummary => item !== null)
          .slice(0, limit);

        return {
          serverOrigin: connection.serverOrigin,
          query,
          count: notes.length,
          notes,
        };
      }

      case FEDIVERSE_CREATE_DRAFT_OP: {
        assertOnlyAllowedKeys(input, ['text', 'cw', 'visibility', 'localOnly', 'replyId']);

        if (typeof input.text !== 'string') {
          throw new Error('MISSKEY_INVALID_INPUT');
        }
        const text = input.text.trim();
        if (!text) {
          throw new Error('MISSKEY_INVALID_INPUT');
        }
        if (text.length > connection.maxNoteTextLength) {
          throw new Error('MISSKEY_NOTE_TOO_LONG');
        }

        let cw: string | null = null;
        if (input.cw !== undefined) {
          if (typeof input.cw !== 'string' || input.cw.trim().length > 512) {
            throw new Error('MISSKEY_INVALID_INPUT');
          }
          cw = input.cw.trim() || null;
        }

        let visibility: MisskeyNoteVisibility = 'public';
        if (input.visibility !== undefined) {
          if (
            typeof input.visibility !== 'string' ||
            !ALLOWED_VISIBILITIES.has(input.visibility as MisskeyNoteVisibility)
          ) {
            throw new Error('MISSKEY_INVALID_INPUT');
          }
          visibility = input.visibility as MisskeyNoteVisibility;
        }

        let localOnly = false;
        if (input.localOnly !== undefined) {
          if (typeof input.localOnly !== 'boolean') {
            throw new Error('MISSKEY_INVALID_INPUT');
          }
          localOnly = input.localOnly;
        }

        let replyId: string | null = null;
        if (input.replyId !== undefined) {
          if (
            typeof input.replyId !== 'string' ||
            !input.replyId.trim() ||
            input.replyId.trim().length > 128
          ) {
            throw new Error('MISSKEY_INVALID_INPUT');
          }
          replyId = input.replyId.trim();
        }

        // Stage locally in userData/misskey-companion/drafts.json — NEVER auto-publish!
        const draft = await this.draftStore.add({
          serverOrigin: connection.serverOrigin,
          userId: connection.userId,
          text,
          cw,
          visibility,
          localOnly,
          replyId,
          source: 'integration',
        });

        return {
          staged: true,
          published: false,
          maxNoteTextLength: connection.maxNoteTextLength,
          draft,
        };
      }
    }
  }

  private async dispatch(
    call: NimiIntegrationProviderCall,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>> {
    if (
      call.targetRef !== this.target ||
      !call.consumerRef ||
      !OPERATION_NAMES.has(call.operation)
    ) {
      throw new Error('MISSKEY_OPERATION_UNAVAILABLE');
    }
    return this.executeOperation(
      call.operation as MisskeyFediverseOperationName,
      call.inputJson,
      signal,
    );
  }

  private async handleCall(call: NimiIntegrationProviderCall): Promise<void> {
    const controller = new AbortController();
    this.active.set(call.callId, controller);
    try {
      let resultJson = '';
      let errorCode = '';
      try {
        resultJson = JSON.stringify(await this.dispatch(call, controller.signal));
      } catch (error) {
        errorCode =
          error instanceof Error && /^MISSKEY_[A-Z0-9_]+$/u.test(error.message)
            ? error.message
            : 'MISSKEY_REQUEST_FAILED';
      }
      if (controller.signal.aborted || this.lifetime.signal.aborted) {
        return;
      }
      await this.integration.completeProvider({
        callId: call.callId,
        resultJson,
        errorCode,
      });
    } finally {
      this.active.delete(call.callId);
    }
  }
}
