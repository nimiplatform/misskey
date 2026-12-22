import type { NimiLocalAppTextTurnEvent, NimiLocalAppTextTurnInput } from '@nimiplatform/sdk/app';
import { describe, expect, it, vi } from 'vitest';
import type { MisskeyNote } from '@/api/misskey-client';
import { EMPTY_COMPOSER, stageCopilotDraftToComposer } from '@/misskey/session-state';
import {
  buildFediverseCopilotContext,
  buildFediverseCopilotMessages,
  FEDIVERSE_COPILOT_SLOT_ID,
  parseSuggestedDraftFromCopilotOutput,
  runFediverseCopilot,
} from '@/nimi/fediverse-copilot';
import { NIMI_CONNECTION_REQUIRED_REASON_CODE, type RequireRuntimeFn } from '@/nimi/runtime';

const LIVE_NOTES: readonly MisskeyNote[] = [
  {
    id: 'note-101',
    createdAt: '2026-12-19T14:20:00.000Z',
    userId: 'u-sara',
    user: {
      id: 'u-sara',
      name: 'Sara Lind',
      username: 'sara',
      host: 'sharkey.example.org',
    },
    text: 'Federation check with **MFM** and #ActivityPub across Sharkey and Misskey!',
    cw: null,
    visibility: 'public',
    renoteCount: 3,
    repliesCount: 1,
    reactions: { '⭐': 4, '🎉': 2 },
    tags: ['activitypub'],
  },
  {
    id: 'note-102',
    createdAt: '2026-12-19T13:05:00.000Z',
    userId: 'u-kenji',
    user: {
      id: 'u-kenji',
      name: 'Kenji Sato',
      username: 'kenji',
      host: null,
    },
    text: 'PostgreSQL query latency improved 40% after upgrading our node #selfhosted',
    cw: 'Server maintenance',
    visibility: 'home',
    renoteCount: 1,
    repliesCount: 0,
    reactions: { '🔥': 3 },
    tags: ['selfhosted'],
  },
];

describe('Misskey AI Fediverse Copilot (composer slot)', () => {
  it('grounds prompts in live timeline notes and connected instance maxNoteTextLength', () => {
    const context = buildFediverseCopilotContext({
      notes: LIVE_NOTES,
      focusedNote: LIVE_NOTES[0],
      instanceName: 'KyotoKey',
      maxNoteTextLength: 500,
      activeFeedLabel: 'Home Timeline',
      currentUsername: 'mina',
    });

    expect(context.maxNoteTextLength).toBe(500);
    expect(context.notes).toHaveLength(2);
    expect(context.focusedNote?.handle).toBe('@sara@sharkey.example.org');

    const messages = buildFediverseCopilotMessages({
      mode: 'draft',
      context,
      userPrompt: 'Draft a friendly reply asking about Sharkey MFM compatibility.',
    });

    const joined = messages.map((m) => m.text).join('\n');
    expect(joined).toContain('KyotoKey');
    expect(joined).toContain('maxNoteTextLength: 500');
    expect(joined).toContain('@sara@sharkey.example.org');
    expect(joined).toContain('@kenji');
    expect(joined).toContain('MUST NOT exceed 500 characters');
    expect(joined).toContain('never auto-published');
  });

  it('streams grounded output via the composer slot and parses suggested drafts respecting maxNoteTextLength', async () => {
    let capturedSlotId: string | undefined;
    let capturedTurnInput: NimiLocalAppTextTurnInput | undefined;
    const streamedChunks: string[] = [];

    const mockChunks = [
      'Here is a reply draft within your instance limit:\n',
      '```json\n',
      '{"text":"@sara@sharkey.example.org Awesome to see smooth **MFM** federation! #ActivityPub","cw":"Federation notes","visibility":"public"}\n',
      '```',
    ];

    const fakeRequireRuntime: RequireRuntimeFn = async (opts) => {
      capturedSlotId = opts?.slotId;
      const scopeController = new AbortController();
      return {
        ok: true,
        scope: {
          signal: scopeController.signal,
          client: {
            ai: {
              text: {
                async streamTurn(input: NimiLocalAppTextTurnInput) {
                  capturedTurnInput = input;
                  async function* generate(): AsyncGenerator<NimiLocalAppTextTurnEvent> {
                    for (const chunk of mockChunks) {
                      yield { type: 'delta', text: chunk } as NimiLocalAppTextTurnEvent;
                    }
                    yield { type: 'completed' } as NimiLocalAppTextTurnEvent;
                  }
                  const iter = generate();
                  return {
                    [Symbol.asyncIterator]: () => iter,
                    cancel: async () => undefined,
                  };
                },
              },
            },
          },
        },
      } as Awaited<ReturnType<RequireRuntimeFn>>;
    };

    const outcome = await runFediverseCopilot({
      mode: 'draft',
      notes: LIVE_NOTES,
      focusedNote: LIVE_NOTES[0],
      instanceName: 'KyotoKey',
      maxNoteTextLength: 500,
      activeFeedLabel: 'Home Timeline',
      currentUsername: 'mina',
      onDelta: (delta) => streamedChunks.push(delta),
      requireRuntimeFn: fakeRequireRuntime,
    });

    expect(capturedSlotId).toBe(FEDIVERSE_COPILOT_SLOT_ID);
    expect(capturedTurnInput?.selection).toEqual({ slotId: 'composer' });
    expect(streamedChunks.length).toBe(mockChunks.length);
    expect(outcome.status).toBe('completed');
    if (outcome.status === 'completed') {
      expect(outcome.suggestedDraft).toEqual({
        text: '@sara@sharkey.example.org Awesome to see smooth **MFM** federation! #ActivityPub',
        cw: 'Federation notes',
        visibility: 'public',
        replyId: 'note-101',
      });
    }

    // Verify strict truncation when a model exceeds maxNoteTextLength
    const overlong = parseSuggestedDraftFromCopilotOutput(
      `\`\`\`json\n{"text":"${'a'.repeat(300)}","cw":null,"visibility":"home"}\n\`\`\``,
      120,
      null,
    );
    expect(overlong?.text.length).toBe(120);
    expect(overlong?.visibility).toBe('home');
  });

  it('returns connection-required without faking output when Nimi Runtime is disconnected', async () => {
    const blockedRequireRuntime: RequireRuntimeFn = async () =>
      ({
        ok: false,
        reason: 'not-connected',
        reasonCode: NIMI_CONNECTION_REQUIRED_REASON_CODE,
        prompted: true,
      }) as Awaited<ReturnType<RequireRuntimeFn>>;

    const outcome = await runFediverseCopilot({
      mode: 'digest',
      notes: LIVE_NOTES,
      maxNoteTextLength: 3000,
      activeFeedLabel: 'Home Timeline',
      requireRuntimeFn: blockedRequireRuntime,
    });

    expect(outcome.status).toBe('connection-required');
  });

  it('stops strictly at staging a composer draft and NEVER triggers network publishing without explicit user confirmation', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      const fakeRequireRuntime: RequireRuntimeFn = async () =>
        ({
          ok: true,
          scope: {
            signal: new AbortController().signal,
            client: {
              ai: {
                text: {
                  async streamTurn() {
                    async function* generate(): AsyncGenerator<NimiLocalAppTextTurnEvent> {
                      yield {
                        type: 'delta',
                        text: '```json\n{"text":"Drafted note for review only","cw":"AI Draft","visibility":"home"}\n```',
                      } as NimiLocalAppTextTurnEvent;
                      yield { type: 'completed' } as NimiLocalAppTextTurnEvent;
                    }
                    const iter = generate();
                    return {
                      [Symbol.asyncIterator]: () => iter,
                      cancel: async () => undefined,
                    };
                  },
                },
              },
            },
          },
        }) as Awaited<ReturnType<RequireRuntimeFn>>;

      const outcome = await runFediverseCopilot({
        mode: 'draft',
        notes: LIVE_NOTES,
        focusedNote: LIVE_NOTES[0],
        maxNoteTextLength: 500,
        activeFeedLabel: 'Home Timeline',
        requireRuntimeFn: fakeRequireRuntime,
      });

      expect(outcome.status).toBe('completed');
      expect(outcome.status === 'completed' && outcome.suggestedDraft).toBeTruthy();

      if (outcome.status === 'completed' && outcome.suggestedDraft) {
        const nextComposer = stageCopilotDraftToComposer(EMPTY_COMPOSER, outcome.suggestedDraft);
        expect(nextComposer.text).toBe('Drafted note for review only');
        expect(nextComposer.cw).toBe('AI Draft');
        expect(nextComposer.cwEnabled).toBe(true);
        expect(nextComposer.visibility).toBe('home');
        expect(nextComposer.replyId).toBe('note-101');
        expect(nextComposer.fromCopilot).toBe(true);
      }

      // Strictly zero external fetch / /api/notes/create calls during AI drafting or staging
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
