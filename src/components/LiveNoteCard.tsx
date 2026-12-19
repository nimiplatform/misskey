import React, { useState } from 'react';
import {
  AlertTriangle,
  Globe,
  Home,
  Lock,
  Mail,
  MessageCircle,
  Paperclip,
  Repeat2,
  SmilePlus,
  Sparkles,
} from 'lucide-react';
import {
  formatUserHandle,
  resolveSameOriginMediaUrl,
  type MisskeyNote,
  type MisskeyNoteVisibility,
} from '@/api/misskey-client';
import { MfmRenderer } from './MfmRenderer';

const QUICK_REACTIONS = ['❤️', '👍', '🎉', '🔥', '✨', '👀'] as const;

interface LiveNoteCardProps {
  readonly note: MisskeyNote;
  readonly serverOrigin: string;
  readonly proxyBaseUrl: string;
  readonly onReact: (noteId: string, reaction: string, alreadyMine: boolean) => Promise<void>;
  readonly onReply: (note: MisskeyNote) => void;
  readonly onSelectHashtag: (tag: string) => void;
  readonly onAskCopilot: (note: MisskeyNote) => void;
}

function VisibilityIcon({ visibility }: { readonly visibility: MisskeyNoteVisibility }) {
  switch (visibility) {
    case 'home':
      return <Home className="w-3 h-3" />;
    case 'followers':
      return <Lock className="w-3 h-3" />;
    case 'specified':
      return <Mail className="w-3 h-3" />;
    default:
      return <Globe className="w-3 h-3" />;
  }
}

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso;
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 14) return `${diffDay}d`;
  return new Date(ts).toLocaleDateString();
}

export const LiveNoteCard: React.FC<LiveNoteCardProps> = ({
  note,
  serverOrigin,
  proxyBaseUrl,
  onReact,
  onReply,
  onSelectHashtag,
  onAskCopilot,
}) => {
  const isPureRenote = Boolean(note.renote && !note.text && !note.cw);
  const target = isPureRenote && note.renote ? note.renote : note;

  const [cwOpen, setCwOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [customReaction, setCustomReaction] = useState('');
  const [reacting, setReacting] = useState(false);

  const avatarSrc = resolveSameOriginMediaUrl(target.user.avatarUrl, serverOrigin, proxyBaseUrl);
  const displayName = target.user.name?.trim() || target.user.username;
  const initials = displayName.slice(0, 2).toUpperCase();
  const reactionEntries = Object.entries(target.reactions ?? {}).filter(([, c]) => c > 0);

  const triggerReaction = async (emoji: string) => {
    const trimmed = emoji.trim();
    if (!trimmed || reacting) return;
    setReacting(true);
    try {
      await onReact(target.id, trimmed, target.myReaction === trimmed);
      setPickerOpen(false);
      setCustomReaction('');
    } finally {
      setReacting(false);
    }
  };

  return (
    <article className="mk-glass-card rounded-2xl p-4 transition-all">
      {isPureRenote && (
        <div
          className="flex items-center gap-1.5 text-xs font-medium mb-2.5"
          style={{ color: 'var(--mk-mint)' }}
        >
          <Repeat2 className="w-3.5 h-3.5" />
          <span>
            Renoted by <strong>{note.user.name?.trim() || note.user.username}</strong> (
            {formatUserHandle(note.user)})
          </span>
        </div>
      )}

      {target.reply && (
        <div
          className="text-xs px-2.5 py-1.5 rounded-lg mb-2.5 truncate"
          style={{
            backgroundColor: 'var(--mk-panel-subtle)',
            color: 'var(--mk-fg-muted)',
            borderLeft: '2px solid var(--mk-accent)',
          }}
        >
          Replying to <strong>{formatUserHandle(target.reply.user)}</strong>:{' '}
          {target.reply.text ?? '(attachment)'}
        </div>
      )}

      <div className="flex items-start gap-3">
        {avatarSrc ? (
          <img
            src={avatarSrc}
            alt={displayName}
            className="w-10 h-10 rounded-full object-cover shrink-0"
            style={{ border: '1px solid var(--mk-divider)' }}
          />
        ) : (
          <div
            className="w-10 h-10 rounded-full shrink-0 flex items-center justify-center text-xs font-bold"
            style={{
              backgroundColor: 'var(--mk-accent-soft)',
              color: 'var(--mk-accent-deep)',
              border: '1px solid var(--mk-accent-ring)',
            }}
          >
            {initials}
          </div>
        )}

        <div className="min-w-0 flex-1">
          <header className="flex items-center justify-between gap-2 flex-wrap">
            <div className="min-w-0 flex items-baseline gap-1.5 flex-wrap">
              <span className="font-semibold text-sm truncate" style={{ color: 'var(--mk-fg)' }}>
                {displayName}
              </span>
              <span className="text-xs truncate font-mono" style={{ color: 'var(--mk-fg-muted)' }}>
                {formatUserHandle(target.user)}
              </span>
            </div>
            <div
              className="flex items-center gap-1.5 text-xs shrink-0"
              style={{ color: 'var(--mk-fg-muted)' }}
              title={`${target.visibility} · ${target.createdAt}`}
            >
              <VisibilityIcon visibility={target.visibility} />
              <time dateTime={target.createdAt} className="tabular-nums">
                {formatRelativeTime(target.createdAt)}
              </time>
            </div>
          </header>

          {target.cw && (
            <div
              className="mt-2 p-2.5 rounded-xl flex items-center justify-between gap-2"
              style={{
                backgroundColor: 'var(--mk-warn-soft)',
                border: '1px solid color-mix(in srgb, var(--mk-warn) 30%, transparent)',
              }}
            >
              <div className="flex items-center gap-1.5 text-xs font-medium min-w-0">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--mk-warn)' }} />
                <span className="truncate" style={{ color: 'var(--mk-fg)' }}>
                  CW: {target.cw}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setCwOpen((prev) => !prev)}
                className="mk-btn-subtle px-2 py-0.5 rounded-lg text-xs font-semibold cursor-pointer shrink-0"
              >
                {cwOpen ? 'Hide' : 'Show more'}
              </button>
            </div>
          )}

          {(!target.cw || cwOpen) && (
            <>
              {target.text && (
                <div className="mt-2">
                  <MfmRenderer text={target.text} onSelectHashtag={onSelectHashtag} />
                </div>
              )}

              {target.files && target.files.length > 0 && (
                <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {target.files.map((file) => {
                    const thumbSrc = resolveSameOriginMediaUrl(
                      file.thumbnailUrl || file.url,
                      serverOrigin,
                      proxyBaseUrl,
                    );
                    const isImage = file.type.startsWith('image/');
                    return (
                      <div
                        key={file.id}
                        className="rounded-xl overflow-hidden text-xs"
                        style={{
                          backgroundColor: 'var(--mk-panel-subtle)',
                          border: '1px solid var(--mk-divider)',
                        }}
                      >
                        {thumbSrc && isImage && !file.isSensitive ? (
                          <img
                            src={thumbSrc}
                            alt={file.comment || file.name}
                            className="w-full max-h-48 object-cover block"
                          />
                        ) : (
                          <div className="p-2.5 flex items-center gap-2">
                            <Paperclip className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">{file.name}</span>
                          </div>
                        )}
                        {file.comment && (
                          <div
                            className="px-2.5 py-1.5 text-[11px] truncate"
                            style={{ color: 'var(--mk-fg-muted)' }}
                          >
                            {file.comment}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {!isPureRenote && target.renote && (
                <div
                  className="mt-2.5 p-3 rounded-xl text-xs"
                  style={{
                    backgroundColor: 'var(--mk-panel-subtle)',
                    border: '1px solid var(--mk-divider)',
                  }}
                >
                  <div className="font-semibold mb-1" style={{ color: 'var(--mk-fg-secondary)' }}>
                    {target.renote.user.name || target.renote.user.username} (
                    {formatUserHandle(target.renote.user)})
                  </div>
                  <div style={{ color: 'var(--mk-fg)' }}>
                    {target.renote.text || '(quoted attachment)'}
                  </div>
                </div>
              )}
            </>
          )}

          {reactionEntries.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 mt-3">
              {reactionEntries.map(([emoji, count]) => {
                const isMine = target.myReaction === emoji;
                return (
                  <button
                    key={emoji}
                    type="button"
                    disabled={reacting}
                    onClick={() => void triggerReaction(emoji)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium cursor-pointer transition-colors"
                    style={{
                      backgroundColor: isMine ? 'var(--mk-accent-soft)' : 'var(--mk-panel-subtle)',
                      color: isMine ? 'var(--mk-accent-deep)' : 'var(--mk-fg-secondary)',
                      border: isMine
                        ? '1px solid var(--mk-accent)'
                        : '1px solid var(--mk-divider)',
                    }}
                  >
                    <span>{emoji}</span>
                    <span className="tabular-nums">{count}</span>
                  </button>
                );
              })}
            </div>
          )}

          <footer className="flex flex-wrap items-center gap-3 mt-3 pt-2 border-t border-[var(--mk-divider)]">
            <button
              type="button"
              onClick={() => onReply(target)}
              className="inline-flex items-center gap-1 text-xs cursor-pointer border-0 bg-transparent px-1 py-0.5 rounded-md"
              style={{ color: 'var(--mk-fg-muted)' }}
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span className="tabular-nums">{target.repliesCount}</span>
            </button>

            <span
              className="inline-flex items-center gap-1 text-xs px-1 py-0.5"
              style={{ color: 'var(--mk-fg-muted)' }}
              title="Renotes"
            >
              <Repeat2 className="w-3.5 h-3.5" />
              <span className="tabular-nums">{target.renoteCount}</span>
            </span>

            <button
              type="button"
              onClick={() => setPickerOpen((prev) => !prev)}
              disabled={reacting}
              className="inline-flex items-center gap-1 text-xs cursor-pointer border-0 bg-transparent px-1 py-0.5 rounded-md"
              style={{ color: pickerOpen ? 'var(--mk-accent-deep)' : 'var(--mk-fg-muted)' }}
            >
              <SmilePlus className="w-3.5 h-3.5" />
              <span>React</span>
            </button>

            <button
              type="button"
              onClick={() => onAskCopilot(target)}
              className="inline-flex items-center gap-1 text-xs cursor-pointer border-0 bg-transparent px-1.5 py-0.5 rounded-md ml-auto"
              style={{ color: 'var(--mk-accent-deep)' }}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Copilot</span>
            </button>
          </footer>

          {pickerOpen && (
            <div
              className="mt-2 p-2 rounded-xl flex flex-wrap items-center gap-1.5"
              style={{
                backgroundColor: 'var(--mk-panel-subtle)',
                border: '1px solid var(--mk-divider)',
              }}
            >
              {QUICK_REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  disabled={reacting}
                  onClick={() => void triggerReaction(emoji)}
                  className="px-2 py-1 rounded-lg text-sm cursor-pointer border-0 bg-transparent hover:bg-[var(--mk-accent-soft)]"
                >
                  {emoji}
                </button>
              ))}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void triggerReaction(customReaction);
                }}
                className="flex items-center gap-1 ml-auto"
              >
                <input
                  type="text"
                  value={customReaction}
                  onChange={(e) => setCustomReaction(e.target.value)}
                  placeholder=":emoji:"
                  className="mk-input rounded-lg px-2 py-1 text-xs w-24 font-mono"
                />
                <button
                  type="submit"
                  disabled={!customReaction.trim() || reacting}
                  className="mk-btn-accent px-2 py-1 rounded-lg text-xs border-0 cursor-pointer"
                >
                  Send
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </article>
  );
};
