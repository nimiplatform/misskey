import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  FileText,
  Loader2,
  MessageSquareText,
  Newspaper,
  PenLine,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { formatUserHandle, type MisskeyNote } from '@/api/misskey-client';
import {
  DEFAULT_COPILOT_PROMPTS,
  runFediverseCopilot,
  type CopilotMode,
  type SuggestedNoteDraft,
} from '@/nimi/fediverse-copilot';

interface FediverseCopilotDrawerProps {
  readonly open: boolean;
  readonly initialMode?: CopilotMode;
  readonly onClose: () => void;
  readonly notes: readonly MisskeyNote[];
  readonly focusedNote: MisskeyNote | null;
  readonly onClearFocusedNote: () => void;
  readonly instanceName: string | null;
  readonly maxNoteTextLength: number;
  readonly activeFeedLabel: string;
  readonly currentUsername: string | null;
  readonly onLoadDraftToComposer: (draft: SuggestedNoteDraft) => void;
}

const MODE_TABS: readonly {
  readonly id: CopilotMode;
  readonly label: string;
  readonly icon: React.FC<{ className?: string }>;
}[] = [
  { id: 'digest', label: 'Timeline Digest', icon: Newspaper },
  { id: 'thread', label: 'Thread Summary', icon: MessageSquareText },
  { id: 'draft', label: 'Draft Note', icon: PenLine },
];

export const FediverseCopilotDrawer: React.FC<FediverseCopilotDrawerProps> = ({
  open,
  initialMode,
  onClose,
  notes,
  focusedNote,
  onClearFocusedNote,
  instanceName,
  maxNoteTextLength,
  activeFeedLabel,
  currentUsername,
  onLoadDraftToComposer,
}) => {
  const [mode, setMode] = useState<CopilotMode>(initialMode ?? 'digest');
  const [prompt, setPrompt] = useState('');
  const [output, setOutput] = useState('');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggestedDraft, setSuggestedDraft] = useState<SuggestedNoteDraft | null>(null);
  const [copied, setCopied] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const outputRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open && initialMode) {
      setMode(initialMode);
    }
  }, [open, initialMode]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (outputRef.current && running) {
      outputRef.current.scrollTop = outputRef.current.scrollHeight;
    }
  }, [output, running]);

  if (!open) {
    return null;
  }

  const handleGenerate = async () => {
    if (running) return;
    setError(null);
    setOutput('');
    setSuggestedDraft(null);
    setCopied(false);

    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);

    try {
      const outcome = await runFediverseCopilot({
        mode,
        notes,
        focusedNote,
        instanceName,
        maxNoteTextLength,
        activeFeedLabel,
        currentUsername,
        userPrompt: prompt,
        signal: controller.signal,
        onDelta: (_delta, accumulated) => {
          setOutput(accumulated);
        },
      });

      if (outcome.status === 'completed') {
        setOutput(outcome.text);
        setSuggestedDraft(outcome.suggestedDraft);
      } else if (outcome.status === 'failed') {
        setError(outcome.message);
      } else if (outcome.status === 'cancelled') {
        if (outcome.partialText) {
          setOutput(outcome.partialText);
        }
      }
      // On 'connection-required', <nimi-shell> displays contextual Nimi Center guidance.
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setRunning(false);
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  const handleCopy = async () => {
    if (!output.trim()) return;
    try {
      await navigator.clipboard.writeText(output);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard write unavailable.
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end"
      style={{ backgroundColor: 'rgba(10, 14, 9, 0.45)' }}
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-label="Fediverse Copilot"
        className="w-full max-w-md h-full flex flex-col p-5 shadow-2xl overflow-y-auto mk-scrollbar"
        style={{
          backgroundColor: 'var(--mk-panel-solid)',
          borderLeft: '1px solid var(--mk-divider)',
          color: 'var(--mk-fg)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2 mb-4">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5" style={{ color: 'var(--mk-accent)' }} />
            <div>
              <h2 className="text-base font-bold m-0">Fediverse Copilot</h2>
              <p className="text-xs m-0" style={{ color: 'var(--mk-fg-muted)' }}>
                Grounded on your live Misskey feed · Alt+M
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Fediverse Copilot"
            className="p-1.5 rounded-lg cursor-pointer border-0 bg-transparent"
            style={{ color: 'var(--mk-fg-muted)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div
          className="px-3 py-2 rounded-xl text-xs mb-3"
          style={{
            backgroundColor: 'var(--mk-panel-subtle)',
            color: 'var(--mk-fg-secondary)',
            border: '1px solid var(--mk-divider)',
          }}
        >
          Grounded on <strong>{Math.min(notes.length, 20)}</strong> live note
          {notes.length === 1 ? '' : 's'} from <strong>{activeFeedLabel}</strong> · Instance limit:{' '}
          <strong>{maxNoteTextLength}</strong> chars · Never auto-publishes
        </div>

        {focusedNote && (
          <div
            className="flex items-start justify-between gap-2 px-3 py-2 rounded-xl text-xs mb-3"
            style={{
              backgroundColor: 'var(--mk-accent-soft)',
              border: '1px solid var(--mk-accent-ring)',
            }}
          >
            <div className="min-w-0">
              <div className="font-semibold" style={{ color: 'var(--mk-accent-deep)' }}>
                Focused note · {formatUserHandle(focusedNote.user)}
              </div>
              <div className="truncate" style={{ color: 'var(--mk-fg-secondary)' }}>
                {focusedNote.text || '(attachment)'}
              </div>
            </div>
            <button
              type="button"
              onClick={onClearFocusedNote}
              aria-label="Clear focused note"
              className="p-0.5 rounded cursor-pointer border-0 bg-transparent shrink-0"
              style={{ color: 'var(--mk-fg-muted)' }}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="grid grid-cols-3 gap-1.5 mb-3">
          {MODE_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = mode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setMode(tab.id)}
                disabled={running}
                className="flex flex-col items-center justify-center gap-1 px-2 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-colors"
                style={{
                  backgroundColor: active ? 'var(--mk-accent-soft)' : 'var(--mk-panel-subtle)',
                  color: active ? 'var(--mk-accent-deep)' : 'var(--mk-fg-secondary)',
                  border: active
                    ? '1px solid var(--mk-accent)'
                    : '1px solid var(--mk-divider)',
                }}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <label
          htmlFor="copilot-prompt-input"
          className="text-xs font-medium mb-1.5"
          style={{ color: 'var(--mk-fg-secondary)' }}
        >
          Prompt (optional — leave blank for default {MODE_TABS.find((t) => t.id === mode)?.label})
        </label>
        <textarea
          id="copilot-prompt-input"
          rows={3}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={DEFAULT_COPILOT_PROMPTS[mode]}
          disabled={running}
          className="mk-input w-full rounded-xl p-3 text-sm resize-none mb-3"
        />

        <div className="flex items-center gap-2 mb-4">
          {!running ? (
            <button
              type="button"
              onClick={handleGenerate}
              disabled={mode !== 'draft' && notes.length === 0 && !focusedNote}
              className="mk-btn-accent flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm cursor-pointer border-0"
            >
              <Sparkles className="w-4 h-4" />
              Run Copilot
            </button>
          ) : (
            <button
              type="button"
              onClick={handleCancel}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold cursor-pointer"
              style={{
                backgroundColor: 'var(--mk-love-soft)',
                color: 'var(--mk-love)',
                border: '1px solid color-mix(in srgb, var(--mk-love) 35%, transparent)',
              }}
            >
              <Square className="w-3.5 h-3.5" />
              Stop Generation
            </button>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="mb-3 p-3 rounded-xl text-xs"
            style={{
              backgroundColor: 'var(--mk-love-soft)',
              color: 'var(--mk-love)',
              border: '1px solid color-mix(in srgb, var(--mk-love) 35%, transparent)',
            }}
          >
            {error}
          </div>
        )}

        <div className="flex items-center justify-between mb-1.5">
          <span className="text-xs font-medium" style={{ color: 'var(--mk-fg-secondary)' }}>
            {running ? (
              <span className="inline-flex items-center gap-1.5">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Generating…
              </span>
            ) : (
              'Copilot Output (AI-generated text — review before publishing)'
            )}
          </span>
          {output.trim() && !running && (
            <button
              type="button"
              onClick={handleCopy}
              className="mk-btn-subtle inline-flex items-center gap-1 text-xs px-2 py-1 rounded-lg cursor-pointer"
            >
              {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          )}
        </div>

        <div
          ref={outputRef}
          className="rounded-xl p-3.5 text-sm leading-relaxed whitespace-pre-wrap mk-scrollbar"
          style={{
            flexShrink: 0,
            maxHeight: '280px',
            overflowY: 'auto',
            backgroundColor: 'var(--mk-panel-subtle)',
            border: '1px solid var(--mk-divider)',
            color: output ? 'var(--mk-fg)' : 'var(--mk-fg-muted)',
            minHeight: '140px',
          }}
        >
          {output ||
            (mode !== 'draft' && notes.length === 0 && !focusedNote
              ? 'Load notes from your connected Misskey instance first, then run Fediverse Copilot.'
              : 'Click "Run Copilot" for a grounded timeline catch-up digest, thread summary, or a note draft respecting your instance character limit.')}
        </div>

        {suggestedDraft && !running && (
          <div
            className="mt-3 p-3 rounded-xl space-y-2"
            style={{
              backgroundColor: 'var(--mk-accent-soft)',
              border: '1px solid var(--mk-accent-ring)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-bold" style={{ color: 'var(--mk-accent-deep)' }}>
                Draft Ready ({suggestedDraft.text.length} / {maxNoteTextLength} chars ·{' '}
                {suggestedDraft.visibility})
              </div>
              <button
                type="button"
                onClick={() => {
                  onLoadDraftToComposer(suggestedDraft);
                  onClose();
                }}
                className="mk-btn-accent inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs border-0 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                Load into Composer
              </button>
            </div>
            {suggestedDraft.cw && (
              <div className="text-xs font-medium" style={{ color: 'var(--mk-warn)' }}>
                CW: {suggestedDraft.cw}
              </div>
            )}
            <p className="text-xs m-0 whitespace-pre-wrap" style={{ color: 'var(--mk-fg)' }}>
              {suggestedDraft.text}
            </p>
          </div>
        )}
      </aside>
    </div>
  );
};
