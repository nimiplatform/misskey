import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Clock,
  Home,
  Radio,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  computeTrendingHashtags,
  createNoteRecord,
  exportActivityPubArchiveJson,
  exportMarkdownArchive,
  filterNotesForStudio,
  importActivityPubArchiveJson,
  importMarkdownArchive,
  toggleNoteClip,
  toggleNoteReaction,
  toggleNoteRenote,
  voteNotePoll,
} from '@/misskey/engine';
import {
  loadWorkspaceFromStorage,
  saveWorkspaceToStorage,
} from '@/misskey/seed';
import type {
  Antenna,
  ClipFolder,
  MisskeyNote,
  MisskeyWorkspaceState,
  StudioTab,
  ThemePreference,
} from '@/misskey/types';
import {
  attachPassiveNimiLifecycle,
  type StreamFediverseTurnOptions,
  type StreamFediverseTurnResult,
} from '@/nimi/adapter';
import { attachMisskeyIntegrationProvider } from '@/nimi/integrations';
import { AiStudioDrawer, type AiPublishPayload } from '@/components/AiStudioDrawer';
import { NoteCard } from '@/components/NoteCard';
import {
  NoteComposer,
  type ComposerSubmitPayload,
} from '@/components/NoteComposer';
import { PortabilityModal } from '@/components/PortabilityModal';
import { RightPanel } from '@/components/RightPanel';
import { StudioSidebar } from '@/components/StudioSidebar';

interface AppProps {
  readonly streamTurnFn?: (
    options: StreamFediverseTurnOptions,
  ) => Promise<StreamFediverseTurnResult>;
}

const THEME_STORAGE_KEY = 'misskey-nimi-theme-v1';

function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function App({ streamTurnFn }: AppProps = {}) {
  const [workspace, setWorkspace] = useState<MisskeyWorkspaceState>(() =>
    loadWorkspaceFromStorage(),
  );
  const [activeTab, setActiveTab] = useState<StudioTab>('home');
  const [activeAntennaId, setActiveAntennaId] = useState<string | null>(
    () => workspace.antennas[0]?.id ?? null,
  );
  const [activeClipId, setActiveClipId] = useState<string | null>(
    () => workspace.clips[0]?.id ?? null,
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [activeHashtag, setActiveHashtag] = useState<string | null>(null);
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [portabilityOpen, setPortabilityOpen] = useState(false);
  const [abortSignalNonce, setAbortSignalNonce] = useState(0);
  const [themePreference, setThemePreference] = useState<ThemePreference>(() => {
    if (typeof window === 'undefined') return 'auto';
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    return saved === 'light' || saved === 'dark' || saved === 'auto' ? saved : 'auto';
  });

  const workspaceRef = useRef<MisskeyWorkspaceState>(workspace);
  workspaceRef.current = workspace;

  // Persist workspace to localStorage whenever it changes
  useEffect(() => {
    saveWorkspaceToStorage(workspace);
  }, [workspace]);

  // Apply surface_tone: auto (syncs with OS prefers-color-scheme unless overridden)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(THEME_STORAGE_KEY, themePreference);

    const applyResolvedTheme = (isDark: boolean) => {
      document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
    };

    if (themePreference === 'dark') {
      applyResolvedTheme(true);
      return;
    }
    if (themePreference === 'light') {
      applyResolvedTheme(false);
      return;
    }

    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    applyResolvedTheme(Boolean(media?.matches));
    const onChange = (event: MediaQueryListEvent) => applyResolvedTheme(event.matches);
    media?.addEventListener?.('change', onChange);
    return () => media?.removeEventListener?.('change', onChange);
  }, [themePreference]);

  // Passive Nimi v2 lifecycle & cross-app notes.v1 provider
  useEffect(() => {
    const detachLifecycle = attachPassiveNimiLifecycle({
      onAbortInFlightWork: () => {
        setAbortSignalNonce((n) => n + 1);
      },
      // Local workspace notes, clips, antennas, and drafts are intentionally preserved
      // across both transient disconnects and sign-out.
    });

    const detachIntegration = attachMisskeyIntegrationProvider({
      store: {
        readWorkspace: () => workspaceRef.current,
        appendNote: (note) => {
          const next: MisskeyWorkspaceState = {
            ...workspaceRef.current,
            notes: [note, ...workspaceRef.current.notes],
          };
          workspaceRef.current = next;
          saveWorkspaceToStorage(next);
          setWorkspace(next);
          return next;
        },
      },
    });

    return () => {
      detachLifecycle();
      detachIntegration();
    };
  }, []);

  const publishedNotes = useMemo(
    () => workspace.notes.filter((note) => note.status === 'published'),
    [workspace.notes],
  );
  const draftsCount = useMemo(
    () =>
      workspace.notes.filter(
        (note) => note.status === 'draft' || note.status === 'scheduled',
      ).length,
    [workspace.notes],
  );
  const activeAntenna = useMemo(
    () =>
      workspace.antennas.find((ant) => ant.id === activeAntennaId) ??
      workspace.antennas[0] ??
      null,
    [workspace.antennas, activeAntennaId],
  );
  const activeClip = useMemo(
    () =>
      workspace.clips.find((clip) => clip.id === activeClipId) ??
      workspace.clips[0] ??
      null,
    [workspace.clips, activeClipId],
  );

  const visibleNotes = useMemo(
    () =>
      filterNotesForStudio(workspace.notes, {
        tab: activeTab,
        activeAntenna: activeTab === 'antennas' ? activeAntenna : null,
        activeClipId: activeTab === 'clips' ? activeClip?.id ?? null : null,
        searchQuery,
        activeHashtag,
      }),
    [
      workspace.notes,
      activeTab,
      activeAntenna,
      activeClip,
      searchQuery,
      activeHashtag,
    ],
  );

  const trendingHashtags = useMemo(
    () => computeTrendingHashtags(workspace.notes, 10),
    [workspace.notes],
  );

  const activeScopeLabel = useMemo(() => {
    if (activeTab === 'antennas' && activeAntenna) {
      return `Antenna: ${activeAntenna.name}`;
    }
    if (activeTab === 'clips' && activeClip) {
      return `Clip: ${activeClip.name}`;
    }
    if (activeTab === 'drafts') return 'Scheduled & Drafts';
    return 'Home Timeline';
  }, [activeTab, activeAntenna, activeClip]);

  const handleCreateNote = (payload: ComposerSubmitPayload) => {
    const newNote = createNoteRecord({
      author: {
        handle: workspace.profile.handle,
        displayName: workspace.profile.displayName,
        avatarEmoji: workspace.profile.avatarEmoji,
        avatarBg: workspace.profile.avatarBg,
        host: workspace.profile.host,
        isLocal: true,
        roleBadge: 'Studio',
      },
      text: payload.text,
      cw: payload.cw,
      visibility: payload.visibility,
      status: payload.status,
      scheduledFor: payload.scheduledFor,
      poll: payload.poll,
      mediaCard: payload.mediaCard,
    });

    setWorkspace((prev) => ({
      ...prev,
      notes: [newNote, ...prev.notes],
    }));

    if (payload.status !== 'published') {
      setActiveTab('drafts');
    }
  };

  const handlePublishAiNote = (payload: AiPublishPayload) => {
    const initialReactions: Record<string, number> = {};
    for (const emoji of payload.suggestedReactions.slice(0, 2)) {
      initialReactions[emoji] = 1;
    }

    const baseTime = Date.now();
    const author = {
      handle: workspace.profile.handle,
      displayName: workspace.profile.displayName,
      avatarEmoji: workspace.profile.avatarEmoji,
      avatarBg: workspace.profile.avatarBg,
      host: workspace.profile.host,
      isLocal: true,
      roleBadge: 'Studio',
    };

    const primaryNote = createNoteRecord({
      author,
      text: payload.text,
      cw: payload.cw,
      visibility: payload.visibility,
      status: payload.asDraft ? 'draft' : 'published',
      tags: payload.hashtags,
      reactions: payload.asDraft ? {} : initialReactions,
      aiGenerated: true,
      createdAt: new Date(baseTime).toISOString(),
    });

    const threadNotes: MisskeyNote[] = (payload.threadReplies ?? []).map(
      (replyText, idx) =>
        createNoteRecord({
          author,
          text: replyText,
          visibility: payload.visibility,
          status: payload.asDraft ? 'draft' : 'published',
          tags: payload.hashtags,
          aiGenerated: true,
          createdAt: new Date(baseTime - (idx + 1) * 1000).toISOString(),
        }),
    );

    setWorkspace((prev) => ({
      ...prev,
      notes: [primaryNote, ...threadNotes, ...prev.notes],
    }));

    setAiDrawerOpen(false);
    setActiveHashtag(null);
    setActiveTab(payload.asDraft ? 'drafts' : 'home');
  };

  const handleToggleReaction = (noteId: string, emoji: string) => {
    setWorkspace((prev) => ({
      ...prev,
      notes: prev.notes.map((note) =>
        note.id === noteId ? toggleNoteReaction(note, emoji) : note,
      ),
    }));
  };

  const handleVotePoll = (noteId: string, choiceId: string) => {
    setWorkspace((prev) => ({
      ...prev,
      notes: prev.notes.map((note) =>
        note.id === noteId ? voteNotePoll(note, choiceId) : note,
      ),
    }));
  };

  const handleToggleRenote = (noteId: string) => {
    setWorkspace((prev) => ({
      ...prev,
      notes: prev.notes.map((note) =>
        note.id === noteId ? toggleNoteRenote(note) : note,
      ),
    }));
  };

  const handleToggleClip = (noteId: string, clipId: string) => {
    setWorkspace((prev) => ({
      ...prev,
      notes: prev.notes.map((note) =>
        note.id === noteId ? toggleNoteClip(note, clipId) : note,
      ),
    }));
  };

  const handleDeleteNote = (noteId: string) => {
    setWorkspace((prev) => ({
      ...prev,
      notes: prev.notes.filter((note) => note.id !== noteId),
    }));
  };

  const handlePublishDraft = (noteId: string) => {
    setWorkspace((prev) => ({
      ...prev,
      notes: prev.notes.map((note) =>
        note.id === noteId
          ? {
              ...note,
              status: 'published',
              scheduledFor: undefined,
              createdAt: new Date().toISOString(),
            }
          : note,
      ),
    }));
  };

  const handleCreateAntenna = (data: Omit<Antenna, 'id'>) => {
    const created: Antenna = {
      ...data,
      id: `ant-${Date.now()}`,
    };
    setWorkspace((prev) => ({
      ...prev,
      antennas: [...prev.antennas, created],
    }));
    setActiveAntennaId(created.id);
    setActiveTab('antennas');
  };

  const handleDeleteAntenna = (antennaId: string) => {
    setWorkspace((prev) => {
      const remaining = prev.antennas.filter((a) => a.id !== antennaId);
      if (activeAntennaId === antennaId) {
        setActiveAntennaId(remaining[0]?.id ?? null);
      }
      return { ...prev, antennas: remaining };
    });
  };

  const handleCreateClip = (data: Omit<ClipFolder, 'id' | 'createdAt'>) => {
    const created: ClipFolder = {
      ...data,
      id: `clip-${Date.now()}`,
      createdAt: new Date().toISOString(),
    };
    setWorkspace((prev) => ({
      ...prev,
      clips: [...prev.clips, created],
    }));
    setActiveClipId(created.id);
    setActiveTab('clips');
  };

  const handleDeleteClip = (clipId: string) => {
    setWorkspace((prev) => {
      const remaining = prev.clips.filter((c) => c.id !== clipId);
      if (activeClipId === clipId) {
        setActiveClipId(remaining[0]?.id ?? null);
      }
      return {
        ...prev,
        clips: remaining,
        notes: prev.notes.map((note) => ({
          ...note,
          clipIds: note.clipIds.filter((id) => id !== clipId),
        })),
      };
    });
  };

  const handleExportJson = () => {
    const json = exportActivityPubArchiveJson(workspace);
    downloadTextFile(
      `misskey-activitypub-archive-${new Date().toISOString().slice(0, 10)}.json`,
      json,
      'application/activity+json',
    );
  };

  const handleExportMarkdown = () => {
    const md = exportMarkdownArchive(workspace);
    downloadTextFile(
      `misskey-notes-archive-${new Date().toISOString().slice(0, 10)}.md`,
      md,
      'text/markdown',
    );
  };

  const handleImportArchive = (raw: string, format: 'json' | 'markdown'): string => {
    if (format === 'json') {
      const result = importActivityPubArchiveJson(raw, workspace);
      setWorkspace(result.state);
      return `Imported ${result.importedNotes} notes, ${result.importedAntennas} antennas, and ${result.importedClips} clips.`;
    }
    const result = importMarkdownArchive(raw, workspace);
    setWorkspace(result.state);
    return `Imported ${result.importedNotes} notes from Markdown archive.`;
  };

  return (
    <div className="min-h-screen px-3 py-4 sm:px-5 lg:px-6">
      <div className="mx-auto grid max-w-[1380px] grid-cols-1 gap-4 lg:grid-cols-[248px_minmax(0,1fr)_300px]">
        {/* Left Navigation Rail */}
        <StudioSidebar
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          onOpenAiDrawer={() => setAiDrawerOpen(true)}
          onOpenPortability={() => setPortabilityOpen(true)}
          publishedCount={publishedNotes.length}
          antennasCount={workspace.antennas.length}
          clipsCount={workspace.clips.length}
          draftsCount={draftsCount}
          profile={workspace.profile}
          themePreference={themePreference}
          onChangeTheme={setThemePreference}
        />

        {/* Center Main Timeline Column */}
        <main className="min-w-0 space-y-4">
          {/* Sticky Studio Header */}
          <header className="mk-glass-card sticky top-3 z-20 rounded-3xl px-4 py-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                  style={{
                    backgroundColor: 'var(--mk-accent-soft)',
                    color: 'var(--mk-accent-deep)',
                  }}
                >
                  {activeTab === 'home' && <Home className="h-4 w-4" />}
                  {activeTab === 'antennas' && <Radio className="h-4 w-4" />}
                  {activeTab === 'clips' && <Bookmark className="h-4 w-4" />}
                  {activeTab === 'drafts' && <Clock className="h-4 w-4" />}
                </span>
                <div className="min-w-0">
                  <h1 className="truncate text-base font-bold leading-tight">
                    {activeScopeLabel}
                  </h1>
                </div>
                <span
                  data-testid="mk-note-count"
                  className="rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums"
                  style={{
                    backgroundColor: 'var(--mk-accent-soft)',
                    color: 'var(--mk-accent-deep)',
                  }}
                >
                  {publishedNotes.length}{' '}
                  {publishedNotes.length === 1 ? 'note' : 'notes'}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
                    style={{ color: 'var(--mk-fg-muted)' }}
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search notes, @handles, #tags..."
                    aria-label="Search timeline notes"
                    className="mk-input w-48 sm:w-60 rounded-xl py-1.5 pl-8 pr-3 text-xs"
                  />
                </div>
              </div>
            </div>

            {/* Contextual Selector Row for Antennas / Clips / Active Hashtag */}
            {activeTab === 'antennas' && workspace.antennas.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {workspace.antennas.map((antenna) => {
                  const selected = activeAntenna?.id === antenna.id;
                  return (
                    <button
                      key={antenna.id}
                      type="button"
                      onClick={() => setActiveAntennaId(antenna.id)}
                      className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1 text-xs font-semibold transition-all cursor-pointer"
                      style={{
                        backgroundColor: selected
                          ? 'var(--mk-accent)'
                          : 'var(--mk-panel-subtle)',
                        color: selected
                          ? 'var(--mk-fg-on-accent)'
                          : 'var(--mk-fg-secondary)',
                      }}
                    >
                      <span>{antenna.icon}</span>
                      <span>{antenna.name}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {activeTab === 'clips' && workspace.clips.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {workspace.clips.map((clip) => {
                  const selected = activeClip?.id === clip.id;
                  return (
                    <button
                      key={clip.id}
                      type="button"
                      onClick={() => setActiveClipId(clip.id)}
                      className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1 text-xs font-semibold transition-all cursor-pointer"
                      style={{
                        backgroundColor: selected
                          ? clip.accent
                          : 'var(--mk-panel-subtle)',
                        color: selected ? '#ffffff' : 'var(--mk-fg-secondary)',
                      }}
                    >
                      <span>{clip.icon}</span>
                      <span>{clip.name}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {activeHashtag && (
              <div className="flex items-center gap-2 text-xs">
                <span style={{ color: 'var(--mk-fg-muted)' }}>Filtered by tag:</span>
                <button
                  type="button"
                  onClick={() => setActiveHashtag(null)}
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-semibold cursor-pointer"
                  style={{
                    backgroundColor: 'var(--mk-hashtag-soft)',
                    color: 'var(--mk-hashtag)',
                  }}
                >
                  #{activeHashtag}
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}
          </header>

          {/* Antenna Rules Banner */}
          {activeTab === 'antennas' && activeAntenna && (
            <div className="mk-glass-card rounded-2xl px-4 py-3 text-xs space-y-1">
              <div className="font-semibold">
                {activeAntenna.icon} {activeAntenna.name} — {activeAntenna.description}
              </div>
              <div className="flex flex-wrap gap-2" style={{ color: 'var(--mk-fg-muted)' }}>
                <span>
                  <strong>Include:</strong>{' '}
                  {activeAntenna.includeKeywords.join(', ') || 'Any note'}
                </span>
                {activeAntenna.excludeKeywords.length > 0 && (
                  <span>
                    <strong>Exclude:</strong> {activeAntenna.excludeKeywords.join(', ')}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Clip Folder Banner */}
          {activeTab === 'clips' && activeClip && (
            <div
              className="mk-glass-card rounded-2xl px-4 py-3 text-xs flex items-center justify-between gap-2"
              style={{ borderLeft: `4px solid ${activeClip.accent}` }}
            >
              <div>
                <div className="font-semibold">
                  {activeClip.icon} {activeClip.name}
                </div>
                <div style={{ color: 'var(--mk-fg-muted)' }}>
                  {activeClip.description}
                </div>
              </div>
              <span
                className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums"
                style={{
                  backgroundColor: 'var(--mk-panel-subtle)',
                  color: 'var(--mk-fg-secondary)',
                }}
              >
                {visibleNotes.length} clipped
              </span>
            </div>
          )}

          {/* Note Composer on Home and Drafts */}
          {(activeTab === 'home' || activeTab === 'drafts') && (
            <NoteComposer onSubmit={handleCreateNote} />
          )}

          {/* Timeline Feed */}
          <section aria-label="Notes timeline" className="space-y-3">
            {visibleNotes.length === 0 ? (
              <div className="mk-glass-card rounded-3xl p-8 text-center space-y-2">
                <div className="text-2xl" aria-hidden="true">
                  🌿
                </div>
                <div className="text-sm font-semibold">
                  No notes match this view yet
                </div>
                <p className="text-xs" style={{ color: 'var(--mk-fg-muted)' }}>
                  {activeTab === 'clips'
                    ? 'Click “Clip” on any note in your Home timeline to save it to this folder.'
                    : activeTab === 'antennas'
                      ? 'Adjust your Antenna keywords or compose a note matching its topics.'
                      : 'Compose a fresh MFM note above or open AI Fediverse Studio for inspiration.'}
                </p>
                {activeTab === 'home' && (
                  <button
                    type="button"
                    onClick={() => setAiDrawerOpen(true)}
                    className="mk-btn-accent mt-2 inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs cursor-pointer"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Draft with AI Studio
                  </button>
                )}
              </div>
            ) : (
              visibleNotes.map((note) => (
                <NoteCard
                  key={note.id}
                  note={note}
                  clips={workspace.clips}
                  reactionPalette={workspace.customReactionPalette}
                  onToggleReaction={handleToggleReaction}
                  onVotePoll={handleVotePoll}
                  onToggleRenote={handleToggleRenote}
                  onToggleClip={handleToggleClip}
                  onSelectHashtag={(tag) => {
                    setActiveHashtag(tag);
                    setActiveTab('home');
                  }}
                  onDeleteNote={handleDeleteNote}
                  onPublishDraft={
                    note.status !== 'published' ? handlePublishDraft : undefined
                  }
                />
              ))
            )}
          </section>
        </main>

        {/* Right Contextual Studio Rail */}
        <RightPanel
          notes={workspace.notes}
          antennas={workspace.antennas}
          clips={workspace.clips}
          activeAntennaId={activeTab === 'antennas' ? activeAntenna?.id ?? null : null}
          activeClipId={activeTab === 'clips' ? activeClip?.id ?? null : null}
          activeHashtag={activeHashtag}
          trendingHashtags={trendingHashtags}
          onSelectAntenna={(id) => {
            setActiveAntennaId(id);
            setActiveTab('antennas');
          }}
          onCreateAntenna={handleCreateAntenna}
          onDeleteAntenna={handleDeleteAntenna}
          onSelectClip={(id) => {
            setActiveClipId(id);
            setActiveTab('clips');
          }}
          onCreateClip={handleCreateClip}
          onDeleteClip={handleDeleteClip}
          onSelectHashtag={(tag) => {
            setActiveHashtag(tag);
            if (tag) setActiveTab('home');
          }}
          onQuickExportJson={handleExportJson}
          onQuickExportMarkdown={handleExportMarkdown}
          onOpenPortability={() => setPortabilityOpen(true)}
        />
      </div>

      {/* On-Demand AI Fediverse Studio Drawer (only mounted when opened) */}
      <AiStudioDrawer
        open={aiDrawerOpen}
        onClose={() => setAiDrawerOpen(false)}
        activeScopeLabel={activeScopeLabel}
        scopedNotes={visibleNotes.length > 0 ? visibleNotes : publishedNotes}
        recentHashtags={trendingHashtags.map((item) => item.tag)}
        onPublishNote={handlePublishAiNote}
        streamTurnFn={streamTurnFn}
        abortSignalNonce={abortSignalNonce}
      />

      {/* Offline Archive & Portability Modal */}
      <PortabilityModal
        open={portabilityOpen}
        onClose={() => setPortabilityOpen(false)}
        onExportJson={handleExportJson}
        onExportMarkdown={handleExportMarkdown}
        onImportContent={handleImportArchive}
      />
    </div>
  );
}
