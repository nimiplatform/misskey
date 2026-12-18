import React, { useState } from 'react';
import {
  Bookmark,
  Download,
  Hash,
  Plus,
  Radio,
  Trash2,
  Upload,
} from 'lucide-react';
import { matchesAntenna, normalizeKeywordList } from '@/misskey/engine';
import type { Antenna, ClipFolder, MisskeyNote } from '@/misskey/types';

interface RightPanelProps {
  readonly notes: readonly MisskeyNote[];
  readonly antennas: readonly Antenna[];
  readonly clips: readonly ClipFolder[];
  readonly activeAntennaId: string | null;
  readonly activeClipId: string | null;
  readonly activeHashtag: string | null;
  readonly trendingHashtags: readonly { readonly tag: string; readonly count: number }[];
  readonly onSelectAntenna: (antennaId: string) => void;
  readonly onCreateAntenna: (antenna: Omit<Antenna, 'id'>) => void;
  readonly onDeleteAntenna: (antennaId: string) => void;
  readonly onSelectClip: (clipId: string) => void;
  readonly onCreateClip: (clip: Omit<ClipFolder, 'id' | 'createdAt'>) => void;
  readonly onDeleteClip: (clipId: string) => void;
  readonly onSelectHashtag: (tag: string | null) => void;
  readonly onQuickExportJson: () => void;
  readonly onQuickExportMarkdown: () => void;
  readonly onOpenPortability: () => void;
}

export function RightPanel({
  notes,
  antennas,
  clips,
  activeAntennaId,
  activeClipId,
  activeHashtag,
  trendingHashtags,
  onSelectAntenna,
  onCreateAntenna,
  onDeleteAntenna,
  onSelectClip,
  onCreateClip,
  onDeleteClip,
  onSelectHashtag,
  onQuickExportJson,
  onQuickExportMarkdown,
  onOpenPortability,
}: RightPanelProps) {
  const [creatingAntenna, setCreatingAntenna] = useState(false);
  const [antName, setAntName] = useState('');
  const [antDesc, setAntDesc] = useState('');
  const [antInclude, setAntInclude] = useState('');
  const [antExclude, setAntExclude] = useState('');

  const [creatingClip, setCreatingClip] = useState(false);
  const [clipName, setClipName] = useState('');
  const [clipDesc, setClipDesc] = useState('');
  const [clipAccent, setClipAccent] = useState('#86b300');

  const handleSaveAntenna = (e: React.FormEvent) => {
    e.preventDefault();
    if (!antName.trim()) return;
    onCreateAntenna({
      name: antName.trim(),
      description: antDesc.trim() || 'Custom local keyword Antenna stream.',
      icon: '📡',
      includeKeywords: normalizeKeywordList(antInclude),
      excludeKeywords: normalizeKeywordList(antExclude),
    });
    setAntName('');
    setAntDesc('');
    setAntInclude('');
    setAntExclude('');
    setCreatingAntenna(false);
  };

  const handleSaveClip = (e: React.FormEvent) => {
    e.preventDefault();
    if (!clipName.trim()) return;
    onCreateClip({
      name: clipName.trim(),
      description: clipDesc.trim() || 'Curated local Clip folder.',
      accent: clipAccent,
      icon: '📎',
      isPublic: true,
    });
    setClipName('');
    setClipDesc('');
    setCreatingClip(false);
  };

  return (
    <aside className="space-y-4 lg:sticky lg:top-4">
      {/* Antennas Card */}
      <section className="mk-glass-card rounded-3xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider">
            <Radio className="h-3.5 w-3.5" style={{ color: 'var(--mk-accent-deep)' }} />
            Antennas
          </h2>
          <button
            type="button"
            onClick={() => setCreatingAntenna((prev) => !prev)}
            className="mk-btn-subtle inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold cursor-pointer"
          >
            <Plus className="h-3 w-3" />
            New
          </button>
        </div>

        {creatingAntenna && (
          <form onSubmit={handleSaveAntenna} className="space-y-2 rounded-2xl p-2.5" style={{ backgroundColor: 'var(--mk-panel-subtle)' }}>
            <input
              type="text"
              value={antName}
              onChange={(e) => setAntName(e.target.value)}
              placeholder="Antenna name (e.g. Pixel Art)"
              aria-label="New Antenna name"
              className="mk-input w-full rounded-lg px-2.5 py-1.5 text-xs"
            />
            <input
              type="text"
              value={antInclude}
              onChange={(e) => setAntInclude(e.target.value)}
              placeholder="Include keywords (comma-separated)"
              aria-label="Antenna include keywords"
              className="mk-input w-full rounded-lg px-2.5 py-1.5 text-xs"
            />
            <input
              type="text"
              value={antExclude}
              onChange={(e) => setAntExclude(e.target.value)}
              placeholder="Exclude keywords (optional)"
              aria-label="Antenna exclude keywords"
              className="mk-input w-full rounded-lg px-2.5 py-1.5 text-xs"
            />
            <input
              type="text"
              value={antDesc}
              onChange={(e) => setAntDesc(e.target.value)}
              placeholder="Short description (optional)"
              aria-label="Antenna description"
              className="mk-input w-full rounded-lg px-2.5 py-1.5 text-xs"
            />
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setCreatingAntenna(false)}
                className="mk-btn-subtle rounded-lg px-2.5 py-1 text-[11px] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!antName.trim()}
                className="mk-btn-accent rounded-lg px-3 py-1 text-[11px] cursor-pointer"
              >
                Create Antenna
              </button>
            </div>
          </form>
        )}

        <div className="space-y-1.5">
          {antennas.map((antenna) => {
            const matchCount = notes.filter((n) => matchesAntenna(n, antenna)).length;
            const active = activeAntennaId === antenna.id;
            return (
              <div
                key={antenna.id}
                className="group flex items-center justify-between gap-2 rounded-2xl px-2.5 py-2 transition-colors"
                style={{
                  backgroundColor: active ? 'var(--mk-accent-soft)' : 'var(--mk-panel-subtle)',
                  border: active
                    ? '1px solid var(--mk-accent)'
                    : '1px solid transparent',
                }}
              >
                <button
                  type="button"
                  onClick={() => onSelectAntenna(antenna.id)}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
                >
                  <span className="text-sm">{antenna.icon}</span>
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold">{antenna.name}</div>
                    <div
                      className="truncate text-[10px]"
                      style={{ color: 'var(--mk-fg-muted)' }}
                    >
                      {antenna.includeKeywords.slice(0, 3).join(', ') || 'All notes'}
                    </div>
                  </div>
                </button>
                <span
                  className="rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums"
                  style={{
                    backgroundColor: 'var(--mk-panel-solid)',
                    color: 'var(--mk-fg-secondary)',
                  }}
                >
                  {matchCount}
                </span>
                {antennas.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onDeleteAntenna(antenna.id)}
                    aria-label={`Delete antenna ${antenna.name}`}
                    className="opacity-0 group-hover:opacity-80 transition-opacity cursor-pointer"
                    style={{ color: 'var(--mk-fg-muted)' }}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Clips Card */}
      <section className="mk-glass-card rounded-3xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider">
            <Bookmark className="h-3.5 w-3.5" style={{ color: 'var(--mk-accent-deep)' }} />
            Clips
          </h2>
          <button
            type="button"
            onClick={() => setCreatingClip((prev) => !prev)}
            className="mk-btn-subtle inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold cursor-pointer"
          >
            <Plus className="h-3 w-3" />
            New
          </button>
        </div>

        {creatingClip && (
          <form onSubmit={handleSaveClip} className="space-y-2 rounded-2xl p-2.5" style={{ backgroundColor: 'var(--mk-panel-subtle)' }}>
            <input
              type="text"
              value={clipName}
              onChange={(e) => setClipName(e.target.value)}
              placeholder="Clip folder name..."
              aria-label="New Clip name"
              className="mk-input w-full rounded-lg px-2.5 py-1.5 text-xs"
            />
            <input
              type="text"
              value={clipDesc}
              onChange={(e) => setClipDesc(e.target.value)}
              placeholder="Folder topic description..."
              aria-label="Clip description"
              className="mk-input w-full rounded-lg px-2.5 py-1.5 text-xs"
            />
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                {['#86b300', '#e87234', '#298fa8', '#229e82', '#9b59b6'].map((swatch) => (
                  <button
                    key={swatch}
                    type="button"
                    onClick={() => setClipAccent(swatch)}
                    aria-label={`Clip accent ${swatch}`}
                    className="h-4 w-4 rounded-full cursor-pointer"
                    style={{
                      backgroundColor: swatch,
                      outline: clipAccent === swatch ? '2px solid var(--mk-fg)' : 'none',
                      outlineOffset: 1,
                    }}
                  />
                ))}
              </div>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setCreatingClip(false)}
                  className="mk-btn-subtle rounded-lg px-2.5 py-1 text-[11px] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!clipName.trim()}
                  className="mk-btn-accent rounded-lg px-3 py-1 text-[11px] cursor-pointer"
                >
                  Create Clip
                </button>
              </div>
            </div>
          </form>
        )}

        <div className="space-y-1.5">
          {clips.map((clip) => {
            const count = notes.filter(
              (n) => n.status === 'published' && n.clipIds.includes(clip.id),
            ).length;
            const active = activeClipId === clip.id;
            return (
              <div
                key={clip.id}
                className="group flex items-center justify-between gap-2 rounded-2xl px-2.5 py-2 transition-colors"
                style={{
                  backgroundColor: active ? 'var(--mk-accent-soft)' : 'var(--mk-panel-subtle)',
                  border: active
                    ? '1px solid var(--mk-accent)'
                    : '1px solid transparent',
                }}
              >
                <button
                  type="button"
                  onClick={() => onSelectClip(clip.id)}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
                >
                  <span
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-xs"
                    style={{ backgroundColor: `${clip.accent}26` }}
                  >
                    {clip.icon}
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold">{clip.name}</div>
                    <div
                      className="truncate text-[10px]"
                      style={{ color: 'var(--mk-fg-muted)' }}
                    >
                      {clip.description}
                    </div>
                  </div>
                </button>
                <span
                  className="rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums"
                  style={{
                    backgroundColor: 'var(--mk-panel-solid)',
                    color: 'var(--mk-fg-secondary)',
                  }}
                >
                  {count}
                </span>
                {clips.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onDeleteClip(clip.id)}
                    aria-label={`Delete clip ${clip.name}`}
                    className="opacity-0 group-hover:opacity-80 transition-opacity cursor-pointer"
                    style={{ color: 'var(--mk-fg-muted)' }}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Trending Hashtags */}
      <section className="mk-glass-card rounded-3xl p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider">
            <Hash className="h-3.5 w-3.5" style={{ color: 'var(--mk-hashtag)' }} />
            Trending Tags
          </h2>
          {activeHashtag && (
            <button
              type="button"
              onClick={() => onSelectHashtag(null)}
              className="text-[11px] font-semibold underline cursor-pointer"
              style={{ color: 'var(--mk-accent-deep)' }}
            >
              Clear
            </button>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {trendingHashtags.map((item) => {
            const active = activeHashtag === item.tag;
            return (
              <button
                key={item.tag}
                type="button"
                onClick={() => onSelectHashtag(active ? null : item.tag)}
                className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-medium transition-all cursor-pointer"
                style={{
                  backgroundColor: active
                    ? 'var(--mk-hashtag)'
                    : 'var(--mk-hashtag-soft)',
                  color: active ? '#ffffff' : 'var(--mk-hashtag)',
                }}
              >
                <span>#{item.tag}</span>
                <span className="text-[10px] opacity-80 tabular-nums">{item.count}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Offline Portability Quick Actions */}
      <section className="mk-glass-card rounded-3xl p-4 space-y-2.5">
        <h2 className="text-xs font-bold uppercase tracking-wider">
          Offline Portability
        </h2>
        <p className="text-xs leading-relaxed" style={{ color: 'var(--mk-fg-muted)' }}>
          100% local in browser storage. Export ActivityPub JSON or Markdown archives anytime.
        </p>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={onQuickExportJson}
            className="mk-btn-subtle inline-flex items-center justify-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer"
          >
            <Download className="h-3 w-3" />
            AP JSON
          </button>
          <button
            type="button"
            onClick={onQuickExportMarkdown}
            className="mk-btn-subtle inline-flex items-center justify-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer"
          >
            <Download className="h-3 w-3" />
            Markdown
          </button>
        </div>
        <button
          type="button"
          onClick={onOpenPortability}
          className="mk-btn-subtle flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-[11px] font-semibold cursor-pointer"
        >
          <Upload className="h-3 w-3" />
          Import JSON / Markdown
        </button>
      </section>
    </aside>
  );
}
