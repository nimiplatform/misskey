import type { MisskeyMeDetailed, MisskeyNote, MisskeyNotification } from '@/api/misskey-client';
import type { ComposerDraftState } from '@/components/NoteComposerBar';
import type { SuggestedNoteDraft } from '@/nimi/fediverse-copilot';
import type { MisskeyHostDraft } from '@/nimi-elements';

export type ActiveTab = 'home' | 'local' | 'notifications' | 'search' | 'drafts';

export const EMPTY_COMPOSER: ComposerDraftState = {
  text: '',
  cw: '',
  cwEnabled: false,
  visibility: 'public',
  localOnly: false,
  visibleUserIdsRaw: '',
  replyToNote: null,
  replyId: null,
  fromCopilot: false,
};

export interface InstanceSessionViewState {
  readonly me: MisskeyMeDetailed | null;
  readonly activeTab: ActiveTab;
  readonly homeNotes: MisskeyNote[];
  readonly localNotes: MisskeyNote[];
  readonly searchNotes: MisskeyNote[];
  readonly notifications: MisskeyNotification[];
  readonly stagedDrafts: readonly MisskeyHostDraft[];
  readonly searchQuery: string;
  readonly submittedQuery: string;
  readonly feedError: string | null;
  readonly actionBanner: string | null;
  readonly composer: ComposerDraftState;
  readonly copilotOpen: boolean;
  readonly copilotFocusedNote: MisskeyNote | null;
}

/**
 * Produces a completely cleared renderer view state for initial mount, disconnect,
 * or switching Misskey instances / authenticated accounts so zero timelines, drafts,
 * composer text, or Copilot focus can leak across instances or identities.
 */
export function createEmptyInstanceSessionState(): InstanceSessionViewState {
  return {
    me: null,
    activeTab: 'home',
    homeNotes: [],
    localNotes: [],
    searchNotes: [],
    notifications: [],
    stagedDrafts: [],
    searchQuery: '',
    submittedQuery: '',
    feedError: null,
    actionBanner: null,
    composer: { ...EMPTY_COMPOSER },
    copilotOpen: false,
    copilotFocusedNote: null,
  };
}

/**
 * Restores a locally staged draft into the composer for explicit user review.
 * Never publishes automatically to the connected Misskey instance.
 */
export function restoreStagedDraftToComposer(draft: MisskeyHostDraft): ComposerDraftState {
  return {
    text: draft.text,
    cw: draft.cw ?? '',
    cwEnabled: Boolean(draft.cw),
    visibility: draft.visibility,
    localOnly: draft.localOnly,
    visibleUserIdsRaw: '',
    replyToNote: null,
    replyId: draft.replyId ?? null,
    fromCopilot: false,
  };
}

/**
 * Loads an AI-generated Fediverse Copilot suggestion strictly into the composer draft
 * for explicit user review and editing — never auto-publishes externally.
 */
export function stageCopilotDraftToComposer(
  prev: ComposerDraftState,
  suggested: SuggestedNoteDraft,
): ComposerDraftState {
  return {
    ...prev,
    text: suggested.text,
    cw: suggested.cw ?? '',
    cwEnabled: Boolean(suggested.cw),
    visibility: suggested.visibility,
    replyId: suggested.replyId ?? prev.replyToNote?.id ?? prev.replyId ?? null,
    fromCopilot: true,
  };
}

export function mergeNotesById(
  existing: readonly MisskeyNote[],
  incoming: readonly MisskeyNote[],
): MisskeyNote[] {
  const seen = new Set(existing.map((n) => n.id));
  const merged = [...existing];
  for (const note of incoming) {
    if (!seen.has(note.id)) {
      seen.add(note.id);
      merged.push(note);
    }
  }
  return merged;
}
