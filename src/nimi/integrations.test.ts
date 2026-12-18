import { describe, expect, it, vi } from 'vitest';
import type { NimiAppIntegrationProvider } from '@nimiplatform/sdk/app';
import { createStarterWorkspace } from '@/misskey/seed';
import type { MisskeyWorkspaceState } from '@/misskey/types';
import {
  dispatchMisskeyNotesOperation,
  MISSKEY_NOTES_CREATE_DRAFT_OP,
  MISSKEY_NOTES_INTEGRATION_ID,
  MISSKEY_NOTES_LIST_OP,
  MISSKEY_NOTES_OPERATIONS,
  requestMisskeyIntegrationRuntime,
  serveMisskeyIntegrationScope,
  type MisskeyIntegrationStore,
} from './integrations';

function createMemoryStore(initial: MisskeyWorkspaceState): MisskeyIntegrationStore {
  let state = initial;
  return {
    readWorkspace: () => state,
    appendNote: (note) => {
      state = { ...state, notes: [note, ...state.notes] };
      return state;
    },
  };
}

describe('Misskey Cross-App Notes Integration Provider (misskey.notes.v1)', () => {
  it('declares notes.list and notes.create_draft with retryPolicy none and supportsCancel false', () => {
    expect(MISSKEY_NOTES_INTEGRATION_ID).toBe('io.github.nimiplatform.misskey.notes.v1');
    expect(MISSKEY_NOTES_OPERATIONS).toHaveLength(2);

    const [listOp, createOp] = MISSKEY_NOTES_OPERATIONS;
    expect(listOp.name).toBe(MISSKEY_NOTES_LIST_OP);
    expect(listOp.effect).toBe('read');
    expect(listOp.retryPolicy).toBe('none');
    expect(listOp.supportsCancel).toBe(false);

    expect(createOp.name).toBe(MISSKEY_NOTES_CREATE_DRAFT_OP);
    expect(createOp.effect).toBe('write');
    expect(createOp.retryPolicy).toBe('none');
    expect(createOp.supportsCancel).toBe(false);
  });

  it('dispatches notes.list with filters and notes.create_draft cleanly', () => {
    const store = createMemoryStore(createStarterWorkspace());

    const listed = dispatchMisskeyNotesOperation(
      store,
      MISSKEY_NOTES_LIST_OP,
      JSON.stringify({ tag: 'mfm', status: 'published' }),
    ) as { totalNotes: number; totalMatched: number; notes: { id: string }[] };

    expect(listed.totalNotes).toBe(12);
    expect(listed.totalMatched).toBeGreaterThanOrEqual(3);
    expect(listed.notes.some((n) => n.id === 'note-welcome-studio')).toBe(true);

    const created = dispatchMisskeyNotesOperation(
      store,
      MISSKEY_NOTES_CREATE_DRAFT_OP,
      JSON.stringify({
        text: 'Cross-app drafted $[sparkle MFM idea] #Misskey',
        cw: 'Idea scratchpad',
        visibility: 'home',
      }),
    ) as { note: { id: string; status: string; cw: string; tags: string[] } };

    expect(created.note.status).toBe('draft');
    expect(created.note.cw).toBe('Idea scratchpad');
    expect(created.note.tags).toContain('misskey');
    expect(store.readWorkspace().notes).toHaveLength(13);

    // Invalid input and unknown operations fail closed with deterministic error codes
    expect(() =>
      dispatchMisskeyNotesOperation(store, MISSKEY_NOTES_CREATE_DRAFT_OP, '{"text":"   "}'),
    ).toThrow('MISSKEY_INVALID_INPUT');
    expect(() =>
      dispatchMisskeyNotesOperation(store, 'notes.delete_all', '{}'),
    ).toThrow('MISSKEY_UNSUPPORTED_OPERATION');
  });

  it('registers, polls, completes calls, and unregisters cleanly on abort', async () => {
    const store = createMemoryStore(createStarterWorkspace());
    const controller = new AbortController();
    let pollCount = 0;

    const completeProvider = vi.fn().mockImplementation(async () => {
      controller.abort();
    });
    const unregisterProvider = vi.fn().mockResolvedValue(undefined);
    const registerProvider = vi.fn().mockResolvedValue({
      targetRef: 'target-misskey-1',
    });
    const pollProvider = vi.fn().mockImplementation(async () => {
      pollCount += 1;
      if (pollCount === 1) {
        return {
          calls: [
            {
              callId: 'call-create-1',
              targetRef: 'target-misskey-1',
              operation: MISSKEY_NOTES_CREATE_DRAFT_OP,
              inputJson: JSON.stringify({
                text: 'Scheduled note from partner app #Fediverse',
                scheduledFor: '2026-12-24T12:00:00.000Z',
              }),
            },
          ],
          canceledCallIds: [],
        };
      }
      return { calls: [], canceledCallIds: [] };
    });

    const provider: NimiAppIntegrationProvider = {
      registerProvider,
      unregisterProvider,
      pollProvider,
      completeProvider,
    };

    await serveMisskeyIntegrationScope(provider, store, controller.signal);

    expect(registerProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        integrationId: MISSKEY_NOTES_INTEGRATION_ID,
      }),
    );
    expect(completeProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        callId: 'call-create-1',
        errorCode: '',
      }),
    );
    const payload = JSON.parse(completeProvider.mock.calls[0][0].resultJson);
    expect(payload.note.status).toBe('scheduled');
    expect(unregisterProvider).toHaveBeenCalledWith({ targetRef: 'target-misskey-1' });
  });

  it('omits action when calling requireNimiRuntime for integration', async () => {
    const spy = vi.fn().mockResolvedValue({ ok: false, reason: 'not-connected' });
    await requestMisskeyIntegrationRuntime({ requireRuntimeFn: spy, silent: true });

    expect(spy).toHaveBeenCalledTimes(1);
    const passedOpts = spy.mock.calls[0][0];
    expect(passedOpts).not.toHaveProperty('action');
    expect(passedOpts.silent).toBe(true);
  });
});
