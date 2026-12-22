import React, { useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  Globe,
  Home,
  Loader2,
  Lock,
  Mail,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import {
  formatUserHandle,
  type MisskeyNote,
  type MisskeyNoteVisibility,
} from '@/api/misskey-client';

export interface ComposerDraftState {
  readonly text: string;
  readonly cw: string;
  readonly cwEnabled: boolean;
  readonly visibility: MisskeyNoteVisibility;
  readonly localOnly: boolean;
  readonly visibleUserIdsRaw: string;
  readonly replyToNote: MisskeyNote | null;
  readonly replyId?: string | null;
  readonly fromCopilot?: boolean;
}

interface NoteComposerBarProps {
  readonly draft: ComposerDraftState;
  readonly maxNoteTextLength: number;
  readonly publishing: boolean;
  readonly savingDraft: boolean;
  readonly onChange: (next: ComposerDraftState) => void;
  readonly onPublish: () => void;
  readonly onSaveDraft: () => void;
  readonly onOpenCopilotDraft: () => void;
}

const VISIBILITY_OPTIONS: readonly {
  readonly id: MisskeyNoteVisibility;
  readonly label: string;
  readonly icon: React.FC<{ className?: string }>;
}[] = [
  { id: 'public', label: 'Public', icon: Globe },
  { id: 'home', label: 'Home', icon: Home },
  { id: 'followers', label: 'Followers', icon: Lock },
  { id: 'specified', label: 'Specified', icon: Mail },
];

export const NoteComposerBar: React.FC<NoteComposerBarProps> = ({
  draft,
  maxNoteTextLength,
  publishing,
  savingDraft,
  onChange,
  onPublish,
  onSaveDraft,
  onOpenCopilotDraft,
}) => {
  const [focused, setFocused] = useState(false);
  const remaining = maxNoteTextLength - draft.text.length;
  const overLimit = remaining < 0;
  const canSubmit = draft.text.trim().length > 0 && !overLimit && !publishing;

  const insertSnippet = (prefix: string, suffix: string, placeholder: string) => {
    const addition = `${prefix}${placeholder}${suffix}`;
    onChange({
      ...draft,
      text: draft.text ? `${draft.text}${draft.text.endsWith(' ') ? '' : ' '}${addition}` : addition,
    });
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && canSubmit) {
      event.preventDefault();
      onPublish();
    }
  };

  return (
    <section
      aria-label="Compose Note"
      className="mk-glass-card rounded-2xl p-4 mb-4 transition-all"
      style={{
        borderColor: focused ? 'var(--mk-accent)' : 'var(--mk-divider)',
      }}
    >
      {(draft.replyToNote || draft.replyId) && (
        <div
          className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs mb-3"
          style={{
            backgroundColor: 'var(--mk-accent-soft)',
            color: 'var(--mk-fg-secondary)',
          }}
        >
          <span className="truncate">
            {draft.replyToNote ? (
              <>
                Replying to <strong>{formatUserHandle(draft.replyToNote.user)}</strong>:{' '}
                {(draft.replyToNote.text ?? '').slice(0, 90)}
              </>
            ) : (
              <>
                Replying to note <code className="font-mono">{draft.replyId}</code>
              </>
            )}
          </span>
          <button
            type="button"
            onClick={() => onChange({ ...draft, replyToNote: null, replyId: null })}
            aria-label="Cancel reply"
            className="p-0.5 rounded cursor-pointer border-0 bg-transparent"
            style={{ color: 'var(--mk-fg-muted)' }}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {draft.fromCopilot && (
        <div
          className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl text-xs mb-2.5"
          style={{
            backgroundColor: 'var(--mk-warn-soft)',
            color: 'var(--mk-warn)',
          }}
        >
          <span>
            AI-drafted text loaded for review — edit as needed and click <strong>Publish Note</strong> to
            post.
          </span>
          <button
            type="button"
            onClick={() => onChange({ ...draft, fromCopilot: false })}
            aria-label="Dismiss notice"
            className="p-0.5 rounded cursor-pointer border-0 bg-transparent"
            style={{ color: 'var(--mk-warn)' }}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {draft.cwEnabled && (
        <div className="mb-2.5">
          <input
            type="text"
            value={draft.cw}
            onChange={(e) => onChange({ ...draft, cw: e.target.value })}
            placeholder="Content Warning (CW) summary…"
            maxLength={512}
            disabled={publishing}
            className="mk-input w-full rounded-xl px-3 py-2 text-xs"
          />
        </div>
      )}

      <textarea
        rows={3}
        value={draft.text}
        onChange={(e) => onChange({ ...draft, text: e.target.value })}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={handleKeyDown}
        placeholder="Write a note to your Misskey instance… (MFM supported · Ctrl+Enter to publish)"
        disabled={publishing}
        className="mk-input w-full rounded-xl p-3 text-sm leading-relaxed resize-y"
        style={{ minHeight: '76px' }}
      />

      {draft.visibility === 'specified' && (
        <div className="mt-2">
          <input
            type="text"
            value={draft.visibleUserIdsRaw}
            onChange={(e) => onChange({ ...draft, visibleUserIdsRaw: e.target.value })}
            placeholder="Optional comma-separated visibleUserIds (for direct / specified notes)"
            disabled={publishing}
            className="mk-input w-full rounded-xl px-3 py-1.5 text-xs font-mono"
          />
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 mt-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <div
            className="inline-flex items-center rounded-xl p-0.5"
            style={{
              backgroundColor: 'var(--mk-panel-subtle)',
              border: '1px solid var(--mk-divider)',
            }}
          >
            {VISIBILITY_OPTIONS.map((opt) => {
              const Icon = opt.icon;
              const active = draft.visibility === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChange({ ...draft, visibility: opt.id })}
                  disabled={publishing}
                  title={`Visibility: ${opt.label}`}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium cursor-pointer border-0 transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--mk-accent-soft)' : 'transparent',
                    color: active ? 'var(--mk-accent-deep)' : 'var(--mk-fg-muted)',
                  }}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{opt.label}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() =>
              onChange({
                ...draft,
                cwEnabled: !draft.cwEnabled,
                cw: draft.cwEnabled ? '' : draft.cw,
              })
            }
            disabled={publishing}
            className="mk-btn-subtle inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium cursor-pointer"
            style={
              draft.cwEnabled
                ? {
                    borderColor: 'var(--mk-warn)',
                    color: 'var(--mk-warn)',
                    backgroundColor: 'var(--mk-warn-soft)',
                  }
                : undefined
            }
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            CW
          </button>

          <button
            type="button"
            onClick={() => onChange({ ...draft, localOnly: !draft.localOnly })}
            disabled={publishing}
            className="mk-btn-subtle px-2.5 py-1.5 rounded-xl text-xs font-medium cursor-pointer"
            style={
              draft.localOnly
                ? {
                    borderColor: 'var(--mk-accent)',
                    color: 'var(--mk-accent-deep)',
                    backgroundColor: 'var(--mk-accent-soft)',
                  }
                : undefined
            }
          >
            Local only
          </button>

          <button
            type="button"
            onClick={() => insertSnippet('**', '**', 'bold')}
            disabled={publishing}
            title="Insert MFM bold"
            className="mk-btn-subtle px-2 py-1 rounded-lg text-xs font-bold cursor-pointer"
          >
            B
          </button>
          <button
            type="button"
            onClick={() => insertSnippet('?<', '>?', 'spoiler')}
            disabled={publishing}
            title="Insert MFM spoiler"
            className="mk-btn-subtle px-2 py-1 rounded-lg text-xs font-mono cursor-pointer"
          >
            ?&lt;&gt;?
          </button>

          <button
            type="button"
            onClick={onOpenCopilotDraft}
            disabled={publishing}
            title="Draft with Fediverse Copilot (Alt+M)"
            className="mk-btn-subtle inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium cursor-pointer"
            style={{ color: 'var(--mk-accent-deep)' }}
          >
            <Sparkles className="w-3.5 h-3.5" />
            Draft with Copilot
          </button>
        </div>

        <div className="flex items-center gap-2 ml-auto">
          <span
            className="text-xs font-mono tabular-nums"
            style={{
              color: overLimit
                ? 'var(--mk-love)'
                : remaining < 120
                  ? 'var(--mk-warn)'
                  : 'var(--mk-fg-muted)',
            }}
          >
            {draft.text.length} / {maxNoteTextLength}
          </span>

          <button
            type="button"
            onClick={onSaveDraft}
            disabled={!draft.text.trim() || overLimit || savingDraft || publishing}
            title="Stage local draft without publishing"
            className="mk-btn-subtle inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer"
          >
            {savingDraft ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <BookmarkPlus className="w-3.5 h-3.5" />
            )}
            Save Draft
          </button>

          <button
            type="button"
            onClick={onPublish}
            disabled={!canSubmit}
            className="mk-btn-accent inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-xs cursor-pointer border-0"
          >
            {publishing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Send className="w-3.5 h-3.5" />
            )}
            {publishing ? 'Publishing…' : 'Publish Note'}
          </button>
        </div>
      </div>
    </section>
  );
};
