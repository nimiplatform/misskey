import React, { useState } from 'react';
import {
  Bookmark,
  Check,
  Clock,
  Eye,
  EyeOff,
  Globe,
  Home,
  Lock,
  Mail,
  Plus,
  Repeat2,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { formatRelativeNoteTime } from '@/misskey/engine';
import type { ClipFolder, MisskeyNote, NoteVisibility } from '@/misskey/types';
import { MfmRenderer } from './MfmRenderer';

interface NoteCardProps {
  readonly note: MisskeyNote;
  readonly clips: readonly ClipFolder[];
  readonly reactionPalette: readonly string[];
  readonly onToggleReaction: (noteId: string, emoji: string) => void;
  readonly onVotePoll: (noteId: string, choiceId: string) => void;
  readonly onToggleRenote: (noteId: string) => void;
  readonly onToggleClip: (noteId: string, clipId: string) => void;
  readonly onSelectHashtag: (tag: string) => void;
  readonly onDeleteNote: (noteId: string) => void;
  readonly onPublishDraft?: (noteId: string) => void;
}

function VisibilityIcon({ visibility }: { readonly visibility: NoteVisibility }) {
  switch (visibility) {
    case 'public':
      return <Globe className="h-3.5 w-3.5" aria-label="Public note" />;
    case 'home':
      return <Home className="h-3.5 w-3.5" aria-label="Home note" />;
    case 'followers':
      return <Lock className="h-3.5 w-3.5" aria-label="Followers-only note" />;
    case 'specified':
      return <Mail className="h-3.5 w-3.5" aria-label="Direct note" />;
  }
}

export function NoteCard({
  note,
  clips,
  reactionPalette,
  onToggleReaction,
  onVotePoll,
  onToggleRenote,
  onToggleClip,
  onSelectHashtag,
  onDeleteNote,
  onPublishDraft,
}: NoteCardProps) {
  const [cwExpanded, setCwExpanded] = useState(!note.cw);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [clipMenuOpen, setClipMenuOpen] = useState(false);

  const reactionEntries = Object.entries(note.reactions).filter(([, count]) => count > 0);
  const totalPollVotes = note.poll
    ? note.poll.choices.reduce((sum, choice) => sum + choice.votes, 0)
    : 0;
  const userVotedPoll = Boolean(note.poll?.choices.some((choice) => choice.voted));

  return (
    <article
      className="mk-glass-card rounded-2xl p-4 transition-all"
      data-note-id={note.id}
    >
      {/* Header Row */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-lg shadow-sm"
            style={{
              backgroundColor: note.author.avatarBg,
              color: '#ffffff',
            }}
            aria-hidden="true"
          >
            {note.author.avatarEmoji}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate font-semibold text-[14.5px]">
                {note.author.displayName}
              </span>
              {note.author.roleBadge && (
                <span
                  className="rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
                  style={{
                    backgroundColor: 'var(--mk-accent-soft)',
                    color: 'var(--mk-accent-deep)',
                  }}
                >
                  {note.author.roleBadge}
                </span>
              )}
              {note.aiGenerated && (
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold"
                  style={{
                    backgroundColor: 'var(--mk-mint-soft)',
                    color: 'var(--mk-mint)',
                  }}
                >
                  <Sparkles className="h-2.5 w-2.5" />
                  AI Drafted
                </span>
              )}
            </div>
            <div
              className="flex items-center gap-1.5 text-xs"
              style={{ color: 'var(--mk-fg-muted)' }}
            >
              <span className="truncate">{note.author.handle}</span>
              <span>·</span>
              <span className="tabular-nums">{formatRelativeNoteTime(note.createdAt)}</span>
              <span title={`Visibility: ${note.visibility}`}>
                <VisibilityIcon visibility={note.visibility} />
              </span>
            </div>
          </div>
        </div>

        {/* Status badge for drafts/scheduled */}
        {note.status !== 'published' && (
          <div className="flex items-center gap-2 shrink-0">
            <span
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold"
              style={{
                backgroundColor: 'var(--mk-warn-soft)',
                color: 'var(--mk-warn)',
              }}
            >
              <Clock className="h-3 w-3" />
              {note.status === 'scheduled' && note.scheduledFor
                ? `Scheduled · ${note.scheduledFor.slice(0, 16).replace('T', ' ')}`
                : 'Draft'}
            </span>
            {onPublishDraft && (
              <button
                type="button"
                onClick={() => onPublishDraft(note.id)}
                className="mk-btn-accent inline-flex items-center gap-1 rounded-xl px-3 py-1 text-xs cursor-pointer"
              >
                <Send className="h-3 w-3" />
                Publish
              </button>
            )}
          </div>
        )}
      </div>

      {/* Content Warning Bar */}
      {note.cw && (
        <div
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs"
          style={{
            backgroundColor: 'var(--mk-warn-soft)',
            border: '1px solid var(--mk-divider)',
          }}
        >
          <span className="font-medium" style={{ color: 'var(--mk-warn)' }}>
            CW: {note.cw}
          </span>
          <button
            type="button"
            onClick={() => setCwExpanded((prev) => !prev)}
            className="mk-btn-subtle inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
          >
            {cwExpanded ? (
              <>
                <EyeOff className="h-3 w-3" />
                Hide content
              </>
            ) : (
              <>
                <Eye className="h-3 w-3" />
                Show content
              </>
            )}
          </button>
        </div>
      )}

      {/* Body MFM + Media + Poll */}
      {cwExpanded && (
        <div className="mt-3 space-y-3">
          <MfmRenderer text={note.text} onSelectHashtag={onSelectHashtag} />

          {/* Media Caption Card */}
          {note.mediaCard && (
            <div
              className="overflow-hidden rounded-2xl p-4"
              style={{
                background: `linear-gradient(135deg, ${note.mediaCard.accent}24, ${note.mediaCard.accent}0b)`,
                border: `1px solid ${note.mediaCard.accent}44`,
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-sm">{note.mediaCard.title}</span>
                {note.mediaCard.badge && (
                  <span
                    className="rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
                    style={{
                      backgroundColor: `${note.mediaCard.accent}26`,
                      color: note.mediaCard.accent,
                    }}
                  >
                    {note.mediaCard.badge}
                  </span>
                )}
              </div>
              <p
                className="mt-1 text-xs leading-relaxed"
                style={{ color: 'var(--mk-fg-secondary)' }}
              >
                ALT: {note.mediaCard.alt}
              </p>
            </div>
          )}

          {/* Interactive Poll */}
          {note.poll && (
            <div
              className="rounded-2xl p-3 space-y-2"
              style={{
                backgroundColor: 'var(--mk-panel-subtle)',
                border: '1px solid var(--mk-divider)',
              }}
            >
              {note.poll.choices.map((choice) => {
                const pct =
                  totalPollVotes > 0
                    ? Math.round((choice.votes / totalPollVotes) * 100)
                    : 0;
                return (
                  <button
                    key={choice.id}
                    type="button"
                    onClick={() => onVotePoll(note.id, choice.id)}
                    aria-pressed={Boolean(choice.voted)}
                    className="relative w-full overflow-hidden rounded-xl px-3 py-2 text-left text-sm transition-all cursor-pointer"
                    style={{
                      border: choice.voted
                        ? '1.5px solid var(--mk-accent)'
                        : '1px solid var(--mk-divider)',
                      backgroundColor: 'var(--mk-panel-solid)',
                    }}
                  >
                    <div
                      className="pointer-events-none absolute inset-y-0 left-0 transition-all duration-300"
                      style={{
                        width: `${userVotedPoll || totalPollVotes > 0 ? pct : 0}%`,
                        backgroundColor: choice.voted
                          ? 'var(--mk-accent-soft)'
                          : 'rgba(134, 179, 0, 0.07)',
                      }}
                    />
                    <div className="relative flex items-center justify-between gap-3">
                      <span className="flex items-center gap-2 font-medium min-w-0">
                        {choice.voted && (
                          <Check
                            className="h-3.5 w-3.5 shrink-0"
                            style={{ color: 'var(--mk-accent-deep)' }}
                          />
                        )}
                        <MfmRenderer
                          text={choice.text}
                          className="text-sm leading-snug"
                        />
                      </span>
                      <span
                        className="shrink-0 text-xs font-semibold tabular-nums"
                        style={{ color: 'var(--mk-fg-muted)' }}
                      >
                        {pct}% ({choice.votes})
                      </span>
                    </div>
                  </button>
                );
              })}
              <div
                className="flex items-center justify-between px-1 pt-0.5 text-[11px] tabular-nums"
                style={{ color: 'var(--mk-fg-muted)' }}
              >
                <span>
                  {totalPollVotes} {totalPollVotes === 1 ? 'vote' : 'votes'} ·{' '}
                  {note.poll.multiple ? 'Multiple choices allowed' : 'Single choice'}
                </span>
                {userVotedPoll && (
                  <span style={{ color: 'var(--mk-accent-deep)' }}>Voted</span>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Custom Emoji Reaction Bar */}
      {note.status === 'published' && (
        <div className="mt-3.5 flex flex-wrap items-center gap-1.5">
          {reactionEntries.map(([emoji, count]) => {
            const active = note.myReactions.includes(emoji);
            return (
              <button
                key={emoji}
                type="button"
                onClick={() => onToggleReaction(note.id, emoji)}
                aria-pressed={active}
                aria-label={`React with ${emoji} (${count})`}
                className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-semibold tabular-nums transition-all cursor-pointer"
                style={{
                  backgroundColor: active
                    ? 'var(--mk-accent-soft)'
                    : 'var(--mk-panel-subtle)',
                  border: active
                    ? '1px solid var(--mk-accent)'
                    : '1px solid var(--mk-divider)',
                  color: active ? 'var(--mk-accent-deep)' : 'var(--mk-fg-secondary)',
                }}
              >
                <span className="text-sm leading-none">{emoji}</span>
                <span>{count}</span>
              </button>
            );
          })}

          <div className="relative">
            <button
              type="button"
              onClick={() => setPickerOpen((prev) => !prev)}
              aria-label="Add emoji reaction"
              className="mk-btn-subtle inline-flex h-7 w-7 items-center justify-center rounded-xl cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
            {pickerOpen && (
              <div
                className="mk-glass-card absolute left-0 top-9 z-20 flex w-56 flex-wrap gap-1 rounded-2xl p-2"
                style={{ boxShadow: 'var(--mk-shadow-float)' }}
              >
                {reactionPalette.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => {
                      onToggleReaction(note.id, emoji);
                      setPickerOpen(false);
                    }}
                    className="flex h-8 w-8 items-center justify-center rounded-xl text-base transition-transform hover:scale-110 cursor-pointer"
                    style={{
                      backgroundColor: note.myReactions.includes(emoji)
                        ? 'var(--mk-accent-soft)'
                        : 'transparent',
                    }}
                    aria-label={`Pick ${emoji}`}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Footer Actions */}
      <div
        className="mt-3 flex items-center justify-between gap-2 pt-2.5 text-xs"
        style={{
          borderTop: '1px solid var(--mk-divider)',
          color: 'var(--mk-fg-muted)',
        }}
      >
        <div className="flex items-center gap-3">
          {note.status === 'published' && (
            <button
              type="button"
              onClick={() => onToggleRenote(note.id)}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium transition-colors cursor-pointer"
              style={{
                color: note.renotedByMe ? 'var(--mk-mint)' : 'var(--mk-fg-muted)',
                backgroundColor: note.renotedByMe
                  ? 'var(--mk-mint-soft)'
                  : 'transparent',
              }}
            >
              <Repeat2 className="h-3.5 w-3.5" />
              <span className="tabular-nums">{note.renoteCount}</span>
            </button>
          )}

          {/* Save to Clip menu */}
          {note.status === 'published' && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setClipMenuOpen((prev) => !prev)}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium transition-colors cursor-pointer"
                style={{
                  color:
                    note.clipIds.length > 0
                      ? 'var(--mk-accent-deep)'
                      : 'var(--mk-fg-muted)',
                  backgroundColor:
                    note.clipIds.length > 0 ? 'var(--mk-accent-soft)' : 'transparent',
                }}
              >
                <Bookmark className="h-3.5 w-3.5" />
                <span>
                  {note.clipIds.length > 0
                    ? `Clipped (${note.clipIds.length})`
                    : 'Clip'}
                </span>
              </button>
              {clipMenuOpen && (
                <div
                  className="mk-glass-card absolute left-0 bottom-9 z-20 w-52 rounded-2xl p-2 space-y-1"
                  style={{ boxShadow: 'var(--mk-shadow-float)' }}
                >
                  <div
                    className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wide"
                    style={{ color: 'var(--mk-fg-muted)' }}
                  >
                    Save to Clip Folder
                  </div>
                  {clips.map((clip) => {
                    const saved = note.clipIds.includes(clip.id);
                    return (
                      <button
                        key={clip.id}
                        type="button"
                        onClick={() => onToggleClip(note.id, clip.id)}
                        className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs font-medium cursor-pointer"
                        style={{
                          backgroundColor: saved
                            ? 'var(--mk-accent-soft)'
                            : 'transparent',
                          color: 'var(--mk-fg)',
                        }}
                      >
                        <span className="truncate">
                          {clip.icon} {clip.name}
                        </span>
                        {saved && (
                          <Check
                            className="h-3.5 w-3.5 shrink-0"
                            style={{ color: 'var(--mk-accent-deep)' }}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => onDeleteNote(note.id)}
          aria-label="Delete note"
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 opacity-70 transition-opacity hover:opacity-100 cursor-pointer"
          style={{ color: 'var(--mk-fg-muted)' }}
        >
          <Trash2 className="h-3.5 w-3.5" />
          <span className="sr-only">Delete</span>
        </button>
      </div>
    </article>
  );
}
