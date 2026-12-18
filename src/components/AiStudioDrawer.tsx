import React, { useEffect, useRef, useState } from 'react';
import {
  FileEdit,
  Loader2,
  Newspaper,
  Send,
  Sparkles,
  StopCircle,
  Wand2,
  X,
} from 'lucide-react';
import type { MisskeyNote, NoteVisibility } from '@/misskey/types';
import {
  SLOT_FEDIVERSE_COPILOT,
  streamFediverseTurn,
  type StreamFediverseTurnOptions,
  type StreamFediverseTurnResult,
} from '@/nimi/adapter';
import {
  buildMfmNoteDraftMessages,
  buildTimelineDigestMessages,
  COPILOT_MAX_TOKENS,
  digestToPublishableMfm,
  parseMfmNoteDraftResponse,
  parseTimelineDigestResponse,
  SAMPLE_DIGEST_BRIEF,
  SAMPLE_DRAFT_BRIEF,
  type CopilotMode,
  type ParsedMfmNoteDraft,
  type ParsedTimelineDigest,
} from '@/nimi/copilot';
import { MfmRenderer } from './MfmRenderer';

export interface AiPublishPayload {
  readonly text: string;
  readonly cw?: string;
  readonly visibility: NoteVisibility;
  readonly hashtags: readonly string[];
  readonly suggestedReactions: readonly string[];
  readonly threadReplies?: readonly string[];
  readonly asDraft?: boolean;
}

interface AiStudioDrawerProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly activeScopeLabel: string;
  readonly scopedNotes: readonly MisskeyNote[];
  readonly recentHashtags: readonly string[];
  readonly onPublishNote: (payload: AiPublishPayload) => void;
  readonly streamTurnFn?: (
    options: StreamFediverseTurnOptions,
  ) => Promise<StreamFediverseTurnResult>;
  readonly abortSignalNonce: number;
}

export function AiStudioDrawer({
  open,
  onClose,
  activeScopeLabel,
  scopedNotes,
  recentHashtags,
  onPublishNote,
  streamTurnFn = streamFediverseTurn,
  abortSignalNonce,
}: AiStudioDrawerProps) {
  const [mode, setMode] = useState<CopilotMode>('draft-note');
  const [prompt, setPrompt] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [rawStream, setRawStream] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [draftResult, setDraftResult] = useState<ParsedMfmNoteDraft | null>(null);
  const [digestResult, setDigestResult] = useState<ParsedTimelineDigest | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);

  // Abort in-flight AI work if Nimi shell loses scope transiently or drawer unmounts
  useEffect(() => {
    if (abortSignalNonce > 0) {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      setStreaming(false);
    }
  }, [abortSignalNonce]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  if (!open) return null;

  const handleLoadSample = () => {
    setErrorMsg(null);
    setPrompt(mode === 'draft-note' ? SAMPLE_DRAFT_BRIEF : SAMPLE_DIGEST_BRIEF);
  };

  const handleCancel = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setStreaming(false);
  };

  const handleGenerate = async () => {
    const effectiveBrief =
      prompt.trim() ||
      (mode === 'draft-note' ? SAMPLE_DRAFT_BRIEF : SAMPLE_DIGEST_BRIEF);
    if (mode === 'draft-note' && !prompt.trim()) {
      setPrompt(effectiveBrief);
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setStreaming(true);
    setErrorMsg(null);
    setRawStream('');
    setDraftResult(null);
    setDigestResult(null);

    const messages =
      mode === 'draft-note'
        ? buildMfmNoteDraftMessages(effectiveBrief, recentHashtags)
        : buildTimelineDigestMessages(activeScopeLabel, scopedNotes, effectiveBrief);

    try {
      const result = await streamTurnFn({
        feature: 'AI Fediverse Studio',
        messages,
        signal: controller.signal,
        maxTokens: COPILOT_MAX_TOKENS,
        temperature: mode === 'draft-note' ? 0.72 : 0.45,
        onDelta: (_chunk, fullText) => {
          setRawStream(fullText);
        },
      });

      if (result.status === 'connection-required') {
        setErrorMsg(
          'Connect your Nimi PC and select a text model in the model pill above to run AI Fediverse Studio.',
        );
        return;
      }

      if (result.status === 'failed') {
        setErrorMsg(result.message || 'AI Fediverse Studio generation failed.');
        return;
      }

      if (result.status === 'canceled') {
        return;
      }

      if (mode === 'draft-note') {
        setDraftResult(parseMfmNoteDraftResponse(result.text, effectiveBrief));
      } else {
        setDigestResult(
          parseTimelineDigestResponse(result.text, activeScopeLabel, scopedNotes),
        );
      }
    } catch (error) {
      setErrorMsg(
        error instanceof Error ? error.message : 'Unexpected AI studio error.',
      );
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setStreaming(false);
    }
  };

  const handlePublish = (asDraft = false) => {
    if (mode === 'draft-note' && draftResult) {
      onPublishNote({
        text: draftResult.text,
        cw: draftResult.cw,
        visibility: draftResult.visibility,
        hashtags: draftResult.hashtags,
        suggestedReactions: draftResult.suggestedReactions,
        threadReplies: draftResult.threadReplies,
        asDraft,
      });
      return;
    }

    if (mode === 'timeline-digest' && digestResult) {
      onPublishNote({
        text: digestToPublishableMfm(digestResult),
        visibility: 'public',
        hashtags: digestResult.trendingTags,
        suggestedReactions: digestResult.suggestedReactions,
        asDraft,
      });
    }
  };

  const hasResult = Boolean(
    (mode === 'draft-note' && draftResult) ||
      (mode === 'timeline-digest' && digestResult),
  );

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end"
      style={{ backgroundColor: 'rgba(10, 14, 9, 0.42)', backdropFilter: 'blur(4px)' }}
    >
      <div className="flex-1" onClick={onClose} aria-hidden="true" />
      <aside
        data-testid="mk-ai-drawer"
        aria-label="AI Fediverse Studio"
        className="mk-glass-card flex h-full w-full max-w-lg flex-col overflow-hidden border-l"
        style={{
          backgroundColor: 'var(--mk-panel-solid)',
          borderColor: 'var(--mk-divider)',
          boxShadow: 'var(--mk-shadow-float)',
        }}
      >
        {/* Drawer Header */}
        <div
          className="flex items-center justify-between gap-2 px-5 py-4"
          style={{ borderBottom: '1px solid var(--mk-divider)' }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl"
              style={{
                backgroundColor: 'var(--mk-accent-soft)',
                color: 'var(--mk-accent-deep)',
              }}
            >
              <Sparkles className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-bold">AI Fediverse Studio</h2>
              <p className="truncate text-[11px]" style={{ color: 'var(--mk-fg-muted)' }}>
                On-demand MFM drafting &amp; Timeline Digest
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <nimi-model-pill slot-id={SLOT_FEDIVERSE_COPILOT}></nimi-model-pill>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close AI Fediverse Studio"
              className="mk-btn-subtle rounded-xl p-1.5 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Mode Switcher */}
          <div
            className="grid grid-cols-2 gap-1.5 rounded-2xl p-1"
            style={{
              backgroundColor: 'var(--mk-panel-subtle)',
              border: '1px solid var(--mk-divider)',
            }}
          >
            <button
              type="button"
              onClick={() => {
                setMode('draft-note');
                setErrorMsg(null);
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition-all cursor-pointer"
              style={{
                backgroundColor:
                  mode === 'draft-note' ? 'var(--mk-panel-solid)' : 'transparent',
                color:
                  mode === 'draft-note' ? 'var(--mk-accent-deep)' : 'var(--mk-fg-muted)',
              }}
            >
              <Wand2 className="h-3.5 w-3.5" />
              Draft MFM Note / Thread
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('timeline-digest');
                setErrorMsg(null);
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition-all cursor-pointer"
              style={{
                backgroundColor:
                  mode === 'timeline-digest' ? 'var(--mk-panel-solid)' : 'transparent',
                color:
                  mode === 'timeline-digest'
                    ? 'var(--mk-accent-deep)'
                    : 'var(--mk-fg-muted)',
              }}
            >
              <Newspaper className="h-3.5 w-3.5" />
              Timeline Digest
            </button>
          </div>

          {/* Grounded Context Info */}
          <div
            className="rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed"
            style={{
              backgroundColor: 'var(--mk-panel-subtle)',
              color: 'var(--mk-fg-secondary)',
            }}
          >
            {mode === 'draft-note' ? (
              <span>
                Describe the note or thread you want to post. AI outputs are generated as
                drafts for your review with tasteful MFM flourishes, optional CW, and
                hashtags.
              </span>
            ) : (
              <span>
                Summarizes <strong>{scopedNotes.length} notes</strong> in{' '}
                <strong>{activeScopeLabel}</strong> into a grounded recap ready to post or
                save as a draft.
              </span>
            )}
          </div>

          {/* Prompt Area */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label
                htmlFor="mk-ai-prompt"
                className="text-xs font-semibold"
                style={{ color: 'var(--mk-fg-secondary)' }}
              >
                {mode === 'draft-note' ? 'Note or Thread Brief' : 'Digest Focus (optional)'}
              </label>
              <button
                type="button"
                data-testid="mk-ai-sample-btn"
                onClick={handleLoadSample}
                className="text-xs font-semibold underline cursor-pointer"
                style={{ color: 'var(--mk-accent-deep)' }}
              >
                Load sample brief
              </button>
            </div>
            <textarea
              id="mk-ai-prompt"
              data-testid="mk-ai-input"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={4}
              placeholder={
                mode === 'draft-note'
                  ? 'e.g. Share a weekend pixel-art emoji drop with $[sparkle ...] and a friendly question...'
                  : 'e.g. Highlight the best MFM tricks and cozy weekend builds...'
              }
              className="mk-input w-full rounded-2xl p-3 text-sm leading-relaxed"
            />
          </div>

          {/* Generate / Cancel */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="mk-ai-generate-btn"
              disabled={streaming}
              onClick={() => void handleGenerate()}
              className="mk-btn-accent flex flex-1 items-center justify-center gap-2 rounded-2xl px-4 py-2.5 text-sm cursor-pointer"
            >
              {streaming ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Generating...
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" />
                  {mode === 'draft-note' ? 'Generate MFM Draft' : 'Summarize Timeline'}
                </>
              )}
            </button>
            {streaming && (
              <button
                type="button"
                onClick={handleCancel}
                className="mk-btn-subtle inline-flex items-center gap-1.5 rounded-2xl px-3.5 py-2.5 text-xs font-semibold cursor-pointer"
              >
                <StopCircle className="h-4 w-4" />
                Stop
              </button>
            )}
          </div>

          {/* Error Display */}
          {errorMsg && (
            <div
              data-testid="mk-ai-error"
              role="alert"
              className="rounded-2xl px-3.5 py-3 text-xs font-medium leading-relaxed"
              style={{
                backgroundColor: 'rgba(221, 46, 68, 0.12)',
                border: '1px solid rgba(221, 46, 68, 0.35)',
                color: 'var(--mk-love)',
              }}
            >
              {errorMsg}
            </div>
          )}

          {/* Streaming Live Preview */}
          {streaming && rawStream && (
            <div
              className="rounded-2xl p-3.5 font-mono text-xs whitespace-pre-wrap break-words"
              style={{
                backgroundColor: 'var(--mk-panel-subtle)',
                border: '1px solid var(--mk-divider)',
                color: 'var(--mk-fg-secondary)',
              }}
            >
              {rawStream}
            </div>
          )}

          {/* Parsed Draft Preview */}
          {mode === 'draft-note' && draftResult && (
            <div
              className="rounded-2xl p-4 space-y-3"
              style={{
                backgroundColor: 'var(--mk-panel-subtle)',
                border: '1.5px solid var(--mk-accent)',
              }}
            >
              <div className="flex items-center justify-between text-xs">
                <span
                  className="font-bold uppercase tracking-wide"
                  style={{ color: 'var(--mk-accent-deep)' }}
                >
                  Generated MFM Preview
                </span>
                <span
                  className="rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase"
                  style={{
                    backgroundColor: 'var(--mk-panel-solid)',
                    color: 'var(--mk-fg-muted)',
                  }}
                >
                  {draftResult.visibility}
                </span>
              </div>

              {draftResult.cw && (
                <div
                  className="rounded-xl px-2.5 py-1.5 text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--mk-warn-soft)',
                    color: 'var(--mk-warn)',
                  }}
                >
                  CW: {draftResult.cw}
                </div>
              )}

              <div
                className="rounded-xl p-3"
                style={{ backgroundColor: 'var(--mk-panel-solid)' }}
              >
                <MfmRenderer text={draftResult.text} />
              </div>

              {draftResult.threadReplies.length > 0 && (
                <div className="space-y-1.5">
                  <div
                    className="text-[11px] font-semibold uppercase tracking-wide"
                    style={{ color: 'var(--mk-fg-muted)' }}
                  >
                    Thread Follow-ups ({draftResult.threadReplies.length})
                  </div>
                  {draftResult.threadReplies.map((reply, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl p-2.5 text-xs"
                      style={{
                        backgroundColor: 'var(--mk-panel-solid)',
                        border: '1px solid var(--mk-divider)',
                      }}
                    >
                      <MfmRenderer text={reply} className="text-xs leading-relaxed" />
                    </div>
                  ))}
                </div>
              )}

              {draftResult.suggestedReactions.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span style={{ color: 'var(--mk-fg-muted)' }}>Suggested reactions:</span>
                  {draftResult.suggestedReactions.map((emoji) => (
                    <span
                      key={emoji}
                      className="rounded-lg px-2 py-0.5"
                      style={{ backgroundColor: 'var(--mk-panel-solid)' }}
                    >
                      {emoji}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Parsed Timeline Digest Preview */}
          {mode === 'timeline-digest' && digestResult && (
            <div
              className="rounded-2xl p-4 space-y-3"
              style={{
                backgroundColor: 'var(--mk-panel-subtle)',
                border: '1.5px solid var(--mk-accent)',
              }}
            >
              <div
                className="text-xs font-bold uppercase tracking-wide"
                style={{ color: 'var(--mk-accent-deep)' }}
              >
                {digestResult.headline}
              </div>
              <p className="text-sm leading-relaxed">{digestResult.summary}</p>
              {digestResult.highlights.length > 0 && (
                <ul className="space-y-1.5 text-xs leading-relaxed">
                  {digestResult.highlights.map((item, idx) => (
                    <li
                      key={idx}
                      className="rounded-xl px-3 py-2"
                      style={{ backgroundColor: 'var(--mk-panel-solid)' }}
                    >
                      • {item}
                    </li>
                  ))}
                </ul>
              )}
              {digestResult.trendingTags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {digestResult.trendingTags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-lg px-2 py-0.5 text-xs font-medium"
                      style={{
                        backgroundColor: 'var(--mk-hashtag-soft)',
                        color: 'var(--mk-hashtag)',
                      }}
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Drawer Footer Publish Bar */}
        {hasResult && (
          <div
            className="flex items-center gap-2 px-5 py-3.5"
            style={{
              borderTop: '1px solid var(--mk-divider)',
              backgroundColor: 'var(--mk-panel-subtle)',
            }}
          >
            <button
              type="button"
              onClick={() => handlePublish(true)}
              className="mk-btn-subtle inline-flex items-center gap-1.5 rounded-2xl px-3.5 py-2.5 text-xs font-semibold cursor-pointer"
            >
              <FileEdit className="h-3.5 w-3.5" />
              Save as Draft
            </button>
            <button
              type="button"
              data-testid="mk-ai-publish-btn"
              onClick={() => handlePublish(false)}
              className="mk-btn-accent flex flex-1 items-center justify-center gap-2 rounded-2xl px-4 py-2.5 text-sm cursor-pointer"
            >
              <Send className="h-4 w-4" />
              Post to Timeline
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}
