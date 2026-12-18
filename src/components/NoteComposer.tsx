import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Clock,
  Eye,
  Image as ImageIcon,
  Plus,
  Save,
  Send,
  X,
} from 'lucide-react';
import {
  NOTE_VISIBILITY_META,
  type MediaCaptionCard,
  type NotePoll,
  type NoteStatus,
  type NoteVisibility,
} from '@/misskey/types';
import { MfmRenderer } from './MfmRenderer';

export interface ComposerSubmitPayload {
  readonly text: string;
  readonly cw?: string;
  readonly visibility: NoteVisibility;
  readonly status: NoteStatus;
  readonly scheduledFor?: string;
  readonly poll?: NotePoll;
  readonly mediaCard?: MediaCaptionCard;
}

interface NoteComposerProps {
  readonly initialText?: string;
  readonly onSubmit: (payload: ComposerSubmitPayload) => void;
}

const MFM_SNIPPETS: readonly {
  readonly label: string;
  readonly snippet: string;
  readonly title: string;
}[] = [
  { label: 'Bold', snippet: '**bold**', title: 'Insert bold text' },
  { label: 'Italic', snippet: '*italic*', title: 'Insert italic text' },
  { label: 'Code', snippet: '`code`', title: 'Insert inline code' },
  { label: 'Spoiler', snippet: '?<secret>?', title: 'Insert click-to-reveal spoiler' },
  {
    label: 'Lime',
    snippet: '$[fg.color=86b300 neon lime]',
    title: 'Insert Misskey lime colored text',
  },
  { label: 'Jelly', snippet: '$[jelly bounce]', title: 'Insert jelly animation' },
  { label: 'Shake', snippet: '$[shake jitter]', title: 'Insert shake animation' },
  { label: 'Sparkle', snippet: '$[sparkle ✨ glow]', title: 'Insert sparkle animation' },
];

export function NoteComposer({ initialText = '', onSubmit }: NoteComposerProps) {
  const [text, setText] = useState(initialText);
  const [showCw, setShowCw] = useState(false);
  const [cw, setCw] = useState('');
  const [visibility, setVisibility] = useState<NoteVisibility>('public');
  const [showPreview, setShowPreview] = useState(false);

  const [showPoll, setShowPoll] = useState(false);
  const [pollMultiple, setPollMultiple] = useState(false);
  const [pollChoices, setPollChoices] = useState<string[]>(['', '']);

  const [showMedia, setShowMedia] = useState(false);
  const [mediaTitle, setMediaTitle] = useState('');
  const [mediaAlt, setMediaAlt] = useState('');
  const [mediaAccent, setMediaAccent] = useState('#86b300');

  const [showSchedule, setShowSchedule] = useState(false);
  const [scheduledFor, setScheduledFor] = useState('');

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const insertSnippet = (snippet: string) => {
    const el = textareaRef.current;
    if (!el) {
      setText((prev) => (prev ? `${prev} ${snippet}` : snippet));
      return;
    }
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? text.length;
    const next = `${text.slice(0, start)}${snippet}${text.slice(end)}`;
    setText(next);
    requestAnimationFrame(() => {
      el.focus();
      const cursor = start + snippet.length;
      el.setSelectionRange(cursor, cursor);
    });
  };

  const resetForm = () => {
    setText('');
    setCw('');
    setShowCw(false);
    setShowPreview(false);
    setShowPoll(false);
    setPollMultiple(false);
    setPollChoices(['', '']);
    setShowMedia(false);
    setMediaTitle('');
    setMediaAlt('');
    setShowSchedule(false);
    setScheduledFor('');
  };

  const handleDispatch = (status: NoteStatus) => {
    const cleanText = text.trim();
    if (!cleanText) return;

    const validPollChoices = pollChoices
      .map((item) => item.trim())
      .filter(Boolean);
    const poll: NotePoll | undefined =
      showPoll && validPollChoices.length >= 2
        ? {
            multiple: pollMultiple,
            choices: validPollChoices.map((choiceText, idx) => ({
              id: `choice-${Date.now()}-${idx}`,
              text: choiceText,
              votes: 0,
            })),
          }
        : undefined;

    const mediaCard: MediaCaptionCard | undefined =
      showMedia && mediaTitle.trim()
        ? {
            id: `media-${Date.now()}`,
            title: mediaTitle.trim(),
            alt: mediaAlt.trim() || mediaTitle.trim(),
            accent: mediaAccent,
            aspect: 'landscape',
            badge: 'Media Card',
          }
        : undefined;

    const effectiveStatus: NoteStatus =
      status === 'draft'
        ? 'draft'
        : showSchedule && scheduledFor.trim()
          ? 'scheduled'
          : 'published';

    onSubmit({
      text: cleanText,
      cw: showCw && cw.trim() ? cw.trim() : undefined,
      visibility,
      status: effectiveStatus,
      scheduledFor:
        effectiveStatus === 'scheduled' && scheduledFor.trim()
          ? new Date(scheduledFor).toISOString()
          : undefined,
      poll,
      mediaCard,
    });
    resetForm();
  };

  return (
    <section
      aria-label="Note Composer"
      className="mk-glass-card rounded-2xl p-4 space-y-3"
    >
      {/* Optional CW input */}
      {showCw && (
        <input
          type="text"
          value={cw}
          onChange={(e) => setCw(e.target.value)}
          placeholder="Content warning (optional spoiler or topic label)..."
          aria-label="Content warning"
          className="mk-input w-full rounded-xl px-3 py-2 text-xs font-medium"
        />
      )}

      {/* Main MFM Textarea */}
      <textarea
        ref={textareaRef}
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={3}
        placeholder="What’s happening in your local Fediverse studio? Try $[sparkle MFM], ?<spoilers>?, or #Hashtags..."
        aria-label="Compose a note"
        className="mk-input w-full resize-y rounded-xl px-3.5 py-2.5 text-sm leading-relaxed"
      />

      {/* MFM Quick-Insert Strip */}
      <div className="flex flex-wrap items-center gap-1.5">
        {MFM_SNIPPETS.map((item) => (
          <button
            key={item.label}
            type="button"
            title={item.title}
            onClick={() => insertSnippet(item.snippet)}
            className="mk-btn-subtle rounded-lg px-2 py-1 text-[11px] font-medium cursor-pointer"
          >
            {item.label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setShowPreview((prev) => !prev)}
          className="ml-auto inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
          style={{
            backgroundColor: showPreview
              ? 'var(--mk-accent-soft)'
              : 'var(--mk-panel-subtle)',
            color: showPreview ? 'var(--mk-accent-deep)' : 'var(--mk-fg-secondary)',
            border: '1px solid var(--mk-divider)',
          }}
        >
          <Eye className="h-3 w-3" />
          {showPreview ? 'Hide Preview' : 'MFM Preview'}
        </button>
      </div>

      {/* Live MFM Preview */}
      {showPreview && text.trim() && (
        <div
          className="rounded-xl p-3"
          style={{
            backgroundColor: 'var(--mk-panel-subtle)',
            border: '1px dashed var(--mk-accent)',
          }}
        >
          <div
            className="mb-1 text-[10px] font-semibold uppercase tracking-wider"
            style={{ color: 'var(--mk-accent-deep)' }}
          >
            Live MFM Preview
          </div>
          <MfmRenderer text={text} />
        </div>
      )}

      {/* Interactive Poll Builder */}
      {showPoll && (
        <div
          className="rounded-xl p-3 space-y-2"
          style={{
            backgroundColor: 'var(--mk-panel-subtle)',
            border: '1px solid var(--mk-divider)',
          }}
        >
          <div className="flex items-center justify-between text-xs font-semibold">
            <span>Poll Builder (min 2 choices)</span>
            <label className="inline-flex items-center gap-1.5 font-normal cursor-pointer">
              <input
                type="checkbox"
                checked={pollMultiple}
                onChange={(e) => setPollMultiple(e.target.checked)}
              />
              Multiple choice
            </label>
          </div>
          {pollChoices.map((choice, idx) => (
            <div key={idx} className="flex items-center gap-2">
              <input
                type="text"
                value={choice}
                onChange={(e) =>
                  setPollChoices((prev) =>
                    prev.map((item, i) => (i === idx ? e.target.value : item)),
                  )
                }
                placeholder={`Choice ${idx + 1}`}
                className="mk-input flex-1 rounded-lg px-2.5 py-1.5 text-xs"
              />
              {pollChoices.length > 2 && (
                <button
                  type="button"
                  onClick={() =>
                    setPollChoices((prev) => prev.filter((_, i) => i !== idx))
                  }
                  aria-label={`Remove choice ${idx + 1}`}
                  className="mk-btn-subtle rounded-lg p-1.5 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ))}
          {pollChoices.length < 6 && (
            <button
              type="button"
              onClick={() => setPollChoices((prev) => [...prev, ''])}
              className="mk-btn-subtle inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs cursor-pointer"
            >
              <Plus className="h-3 w-3" />
              Add choice
            </button>
          )}
        </div>
      )}

      {/* Media Caption Card Builder */}
      {showMedia && (
        <div
          className="rounded-xl p-3 space-y-2"
          style={{
            backgroundColor: 'var(--mk-panel-subtle)',
            border: '1px solid var(--mk-divider)',
          }}
        >
          <div className="flex items-center justify-between text-xs font-semibold">
            <span>Media Caption Card</span>
            <div className="flex items-center gap-1.5">
              {['#86b300', '#229e82', '#298fa8', '#e87234', '#9b59b6'].map((swatch) => (
                <button
                  key={swatch}
                  type="button"
                  onClick={() => setMediaAccent(swatch)}
                  aria-label={`Card color ${swatch}`}
                  className="h-4 w-4 rounded-full cursor-pointer"
                  style={{
                    backgroundColor: swatch,
                    outline: mediaAccent === swatch ? '2px solid var(--mk-fg)' : 'none',
                    outlineOffset: 1,
                  }}
                />
              ))}
            </div>
          </div>
          <input
            type="text"
            value={mediaTitle}
            onChange={(e) => setMediaTitle(e.target.value)}
            placeholder="Card title (e.g. Weekend Sketchbook Drop)"
            className="mk-input w-full rounded-lg px-2.5 py-1.5 text-xs"
          />
          <input
            type="text"
            value={mediaAlt}
            onChange={(e) => setMediaAlt(e.target.value)}
            placeholder="Accessible ALT description..."
            className="mk-input w-full rounded-lg px-2.5 py-1.5 text-xs"
          />
        </div>
      )}

      {/* Schedule DateTime */}
      {showSchedule && (
        <div className="flex items-center gap-2 text-xs">
          <label className="font-medium" style={{ color: 'var(--mk-fg-secondary)' }}>
            Schedule for:
          </label>
          <input
            type="datetime-local"
            value={scheduledFor}
            onChange={(e) => setScheduledFor(e.target.value)}
            className="mk-input rounded-lg px-2.5 py-1 text-xs"
          />
        </div>
      )}

      {/* Bottom Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowCw((prev) => !prev)}
            title="Toggle Content Warning"
            className="mk-btn-subtle inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium cursor-pointer"
            style={
              showCw
                ? {
                    borderColor: 'var(--mk-warn)',
                    color: 'var(--mk-warn)',
                  }
                : undefined
            }
          >
            <AlertTriangle className="h-3.5 w-3.5" />
            CW
          </button>

          <button
            type="button"
            onClick={() => setShowPoll((prev) => !prev)}
            title="Toggle Poll Builder"
            className="mk-btn-subtle inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium cursor-pointer"
            style={
              showPoll
                ? {
                    borderColor: 'var(--mk-accent)',
                    color: 'var(--mk-accent-deep)',
                  }
                : undefined
            }
          >
            <BarChart3 className="h-3.5 w-3.5" />
            Poll
          </button>

          <button
            type="button"
            onClick={() => setShowMedia((prev) => !prev)}
            title="Attach Media Caption Card"
            className="mk-btn-subtle inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium cursor-pointer"
            style={
              showMedia
                ? {
                    borderColor: 'var(--mk-accent)',
                    color: 'var(--mk-accent-deep)',
                  }
                : undefined
            }
          >
            <ImageIcon className="h-3.5 w-3.5" />
            Card
          </button>

          <button
            type="button"
            onClick={() => setShowSchedule((prev) => !prev)}
            title="Schedule note"
            className="mk-btn-subtle inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium cursor-pointer"
            style={
              showSchedule
                ? {
                    borderColor: 'var(--mk-accent)',
                    color: 'var(--mk-accent-deep)',
                  }
                : undefined
            }
          >
            <Clock className="h-3.5 w-3.5" />
            Schedule
          </button>

          <select
            value={visibility}
            onChange={(e) => setVisibility(e.target.value as NoteVisibility)}
            aria-label="Note visibility"
            className="mk-input rounded-xl px-2.5 py-1.5 text-xs font-medium cursor-pointer"
          >
            {(Object.keys(NOTE_VISIBILITY_META) as NoteVisibility[]).map((vis) => (
              <option key={vis} value={vis}>
                {NOTE_VISIBILITY_META[vis].label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={!text.trim()}
            onClick={() => handleDispatch('draft')}
            className="mk-btn-subtle inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" />
            Save Draft
          </button>
          <button
            type="button"
            disabled={!text.trim()}
            onClick={() => handleDispatch('published')}
            className="mk-btn-accent inline-flex items-center gap-1.5 rounded-xl px-4 py-1.5 text-xs cursor-pointer"
          >
            <Send className="h-3.5 w-3.5" />
            {showSchedule && scheduledFor ? 'Schedule Note' : 'Note'}
          </button>
        </div>
      </div>
    </section>
  );
}
