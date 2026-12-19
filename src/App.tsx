import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Bell,
  FileEdit,
  Globe,
  Home,
  Loader2,
  LogOut,
  Moon,
  RefreshCw,
  Search,
  Sparkles,
  Sun,
  SwitchCamera,
  Trash2,
} from 'lucide-react';
import {
  createMisskeyClient,
  type MisskeyMeDetailed,
  type MisskeyNote,
  type MisskeyNotification,
} from '@/api/misskey-client';
import { ConnectInstanceView } from '@/components/ConnectInstanceView';
import { FediverseCopilotDrawer } from '@/components/FediverseCopilotDrawer';
import { LiveNoteCard } from '@/components/LiveNoteCard';
import { MisskeyBrandMark } from '@/components/MisskeyBrandMark';
import {
  NoteComposerBar,
  type ComposerDraftState,
} from '@/components/NoteComposerBar';
import { NotificationsView } from '@/components/NotificationsView';
import type { CopilotMode, SuggestedNoteDraft } from '@/nimi/fediverse-copilot';
import { attachPassiveNimiLifecycle } from '@/nimi/runtime';
import type { MisskeyHostConnectionInfo, MisskeyHostDraft } from '@/nimi-elements';

type ActiveTab = 'home' | 'local' | 'notifications' | 'search' | 'drafts';

const EMPTY_COMPOSER: ComposerDraftState = {
  text: '',
  cw: '',
  cwEnabled: false,
  visibility: 'public',
  localOnly: false,
  visibleUserIdsRaw: '',
  replyToNote: null,
  fromCopilot: false,
};

function getInitialTheme(): 'light' | 'dark' {
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

export const App: React.FC = () => {
  const [theme, setTheme] = useState<'light' | 'dark'>(getInitialTheme);
  const [bootLoading, setBootLoading] = useState(true);
  const [connection, setConnection] = useState<MisskeyHostConnectionInfo | null>(null);
  const [switchingInstance, setSwitchingInstance] = useState(false);

  const [me, setMe] = useState<MisskeyMeDetailed | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('home');
  const [homeNotes, setHomeNotes] = useState<MisskeyNote[]>([]);
  const [localNotes, setLocalNotes] = useState<MisskeyNote[]>([]);
  const [searchNotes, setSearchNotes] = useState<MisskeyNote[]>([]);
  const [notifications, setNotifications] = useState<MisskeyNotification[]>([]);
  const [stagedDrafts, setStagedDrafts] = useState<readonly MisskeyHostDraft[]>([]);

  const [searchQuery, setSearchQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [feedLoading, setFeedLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [feedError, setFeedError] = useState<string | null>(null);

  const [composer, setComposer] = useState<ComposerDraftState>(EMPTY_COMPOSER);
  const [publishing, setPublishing] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [actionBanner, setActionBanner] = useState<string | null>(null);

  const [copilotOpen, setCopilotOpen] = useState(false);
  const [copilotInitialMode, setCopilotInitialMode] = useState<CopilotMode>('digest');
  const [copilotFocusedNote, setCopilotFocusedNote] = useState<MisskeyNote | null>(null);

  const client = useMemo(
    () => (connection ? createMisskeyClient(connection.proxyBaseUrl) : null),
    [connection],
  );

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!media) return;
    const onChange = (event: MediaQueryListEvent) => {
      setTheme(event.matches ? 'dark' : 'light');
    };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  // Passively attach Nimi lifecycle listeners (NEVER prompts Nimi sign-in on startup).
  useEffect(() => {
    return attachPassiveNimiLifecycle();
  }, []);

  // Global Alt+M shortcut to open/close Fediverse Copilot drawer on demand.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'm') {
        if (!connection || switchingInstance) return;
        event.preventDefault();
        setCopilotOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [connection, switchingInstance]);

  // Restore persisted connection on startup (if previously configured by user).
  useEffect(() => {
    let active = true;
    const loadConnection = async () => {
      try {
        const saved = await window.misskeyNimiHost?.getConnection();
        if (active && saved) {
          setConnection(saved);
        }
      } catch {
        // Fresh unconfigured state
      } finally {
        if (active) setBootLoading(false);
      }
    };
    void loadConnection();
    return () => {
      active = false;
    };
  }, []);

  const refreshDrafts = useCallback(async () => {
    if (!window.misskeyNimiHost || !connection) return;
    try {
      const list = await window.misskeyNimiHost.listDrafts();
      setStagedDrafts(list);
    } catch {
      // Ignore transient draft read errors
    }
  }, [connection]);

  const loadActiveView = useCallback(
    async (tab: ActiveTab, opts?: { readonly queryOverride?: string; readonly append?: boolean }) => {
      if (!client) return;
      const append = Boolean(opts?.append);
      if (append) {
        setLoadingMore(true);
      } else {
        setFeedLoading(true);
      }
      setFeedError(null);

      try {
        if (tab === 'home') {
          const untilId = append && homeNotes.length > 0 ? homeNotes[homeNotes.length - 1]?.id : undefined;
          const items = await client.getHomeTimeline({ limit: 25, untilId });
          setHomeNotes((prev) => (append ? mergeNotesById(prev, items) : items));
        } else if (tab === 'local') {
          const untilId =
            append && localNotes.length > 0 ? localNotes[localNotes.length - 1]?.id : undefined;
          const items = await client.getLocalTimeline({ limit: 25, untilId });
          setLocalNotes((prev) => (append ? mergeNotesById(prev, items) : items));
        } else if (tab === 'notifications') {
          const untilId =
            append && notifications.length > 0
              ? notifications[notifications.length - 1]?.id
              : undefined;
          const items = await client.getNotifications({ limit: 30, untilId });
          setNotifications((prev) => (append ? [...prev, ...items] : items));
        } else if (tab === 'search') {
          const query = (opts?.queryOverride ?? submittedQuery).trim();
          if (!query) {
            setSearchNotes([]);
            return;
          }
          const offset = append ? searchNotes.length : 0;
          const items = await client.searchNotes({ query, limit: 25, offset });
          setSearchNotes((prev) => (append ? mergeNotesById(prev, items) : items));
        } else if (tab === 'drafts') {
          await refreshDrafts();
        }
      } catch (cause) {
        setFeedError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setFeedLoading(false);
        setLoadingMore(false);
      }
    },
    [client, homeNotes, localNotes, notifications, refreshDrafts, searchNotes.length, submittedQuery],
  );

  // Load account details, Home timeline, and staged drafts when connected.
  useEffect(() => {
    if (!client || !connection) {
      setMe(null);
      setHomeNotes([]);
      setLocalNotes([]);
      setSearchNotes([]);
      setNotifications([]);
      setStagedDrafts([]);
      return;
    }

    let cancelled = false;
    setFeedLoading(true);
    setFeedError(null);

    void Promise.all([
      client.getMe().catch(() => null),
      client.getHomeTimeline({ limit: 25 }),
      window.misskeyNimiHost?.listDrafts().catch(() => []),
    ])
      .then(([profile, timeline, drafts]) => {
        if (cancelled) return;
        if (profile) setMe(profile);
        setHomeNotes(timeline);
        if (drafts) setStagedDrafts(drafts);
      })
      .catch((cause) => {
        if (cancelled) return;
        setFeedError(cause instanceof Error ? cause.message : String(cause));
      })
      .finally(() => {
        if (!cancelled) setFeedLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [client, connection]);

  const handleTabChange = (next: ActiveTab) => {
    setActiveTab(next);
    setFeedError(null);
    if (next === 'home' && homeNotes.length === 0) {
      void loadActiveView('home');
    } else if (next === 'local' && localNotes.length === 0) {
      void loadActiveView('local');
    } else if (next === 'notifications' && notifications.length === 0) {
      void loadActiveView('notifications');
    } else if (next === 'drafts') {
      void refreshDrafts();
    }
  };

  const handlePublishNote = async () => {
    if (!client || !composer.text.trim()) return;
    setPublishing(true);
    setFeedError(null);
    setActionBanner(null);

    try {
      const visibleUserIds =
        composer.visibility === 'specified'
          ? composer.visibleUserIdsRaw
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined;

      const { createdNote } = await client.createNote({
        text: composer.text.trim(),
        cw: composer.cwEnabled && composer.cw.trim() ? composer.cw.trim() : null,
        visibility: composer.visibility,
        localOnly: composer.localOnly,
        replyId: composer.replyToNote?.id ?? null,
        visibleUserIds,
      });

      setHomeNotes((prev) => [createdNote, ...prev.filter((n) => n.id !== createdNote.id)]);
      if (composer.visibility === 'public') {
        setLocalNotes((prev) =>
          prev.length > 0 ? [createdNote, ...prev.filter((n) => n.id !== createdNote.id)] : prev,
        );
      }
      setComposer(EMPTY_COMPOSER);
      setActionBanner(`Note published to ${connection?.instanceName || connection?.serverOrigin}.`);
      setTimeout(() => setActionBanner(null), 3500);
    } catch (cause) {
      setFeedError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPublishing(false);
    }
  };

  const handleSaveLocalDraft = async () => {
    if (!window.misskeyNimiHost || !composer.text.trim()) return;
    setSavingDraft(true);
    setFeedError(null);
    try {
      await window.misskeyNimiHost.saveDraft({
        text: composer.text.trim(),
        cw: composer.cwEnabled && composer.cw.trim() ? composer.cw.trim() : null,
        visibility: composer.visibility,
        localOnly: composer.localOnly,
        replyId: composer.replyToNote?.id ?? null,
      });
      await refreshDrafts();
      setActionBanner('Draft staged locally (not published to server).');
      setTimeout(() => setActionBanner(null), 3000);
    } catch (cause) {
      setFeedError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSavingDraft(false);
    }
  };

  const handleDeleteDraft = async (draftId: string) => {
    if (!window.misskeyNimiHost) return;
    await window.misskeyNimiHost.deleteDraft({ id: draftId });
    await refreshDrafts();
  };

  const handleReact = async (noteId: string, reaction: string, alreadyMine: boolean) => {
    if (!client) return;
    setFeedError(null);
    try {
      if (alreadyMine) {
        await client.deleteReaction(noteId);
      } else {
        await client.createReaction(noteId, reaction);
      }
      const updateList = (list: MisskeyNote[]): MisskeyNote[] =>
        list.map((item) => {
          const targetId = item.renote && !item.text ? item.renote.id : item.id;
          if (targetId !== noteId) return item;
          const applyReaction = (target: MisskeyNote): MisskeyNote => {
            const nextReactions: Record<string, number> = { ...target.reactions };
            if (target.myReaction && nextReactions[target.myReaction]) {
              nextReactions[target.myReaction] = Math.max(0, nextReactions[target.myReaction] - 1);
              if (nextReactions[target.myReaction] === 0) {
                delete nextReactions[target.myReaction];
              }
            }
            if (!alreadyMine) {
              nextReactions[reaction] = (nextReactions[reaction] ?? 0) + 1;
            }
            return {
              ...target,
              reactions: nextReactions,
              myReaction: alreadyMine ? null : reaction,
            };
          };
          if (item.renote && !item.text) {
            return { ...item, renote: applyReaction(item.renote) };
          }
          return applyReaction(item);
        });

      setHomeNotes(updateList);
      setLocalNotes(updateList);
      setSearchNotes(updateList);
    } catch (cause) {
      setFeedError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const handleSearchSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;
    setSubmittedQuery(q);
    setActiveTab('search');
    void loadActiveView('search', { queryOverride: q });
  };

  const handleHashtagClick = (tag: string) => {
    const query = `#${tag}`;
    setSearchQuery(query);
    setSubmittedQuery(query);
    setActiveTab('search');
    void loadActiveView('search', { queryOverride: query });
  };

  const handleDisconnect = async () => {
    await window.misskeyNimiHost?.disconnect();
    setConnection(null);
    setSwitchingInstance(false);
    setComposer(EMPTY_COMPOSER);
    setCopilotOpen(false);
    setCopilotFocusedNote(null);
  };

  const handleLoadCopilotDraft = (suggested: SuggestedNoteDraft) => {
    setComposer((prev) => ({
      ...prev,
      text: suggested.text,
      cw: suggested.cw ?? '',
      cwEnabled: Boolean(suggested.cw),
      visibility: suggested.visibility,
      fromCopilot: true,
    }));
  };

  const activeNotes: readonly MisskeyNote[] =
    activeTab === 'local'
      ? localNotes
      : activeTab === 'search'
        ? searchNotes
        : homeNotes;

  const activeFeedLabel =
    activeTab === 'home'
      ? 'Home Timeline'
      : activeTab === 'local'
        ? 'Local Timeline'
        : activeTab === 'notifications'
          ? 'Notifications'
          : activeTab === 'search'
            ? submittedQuery
              ? `Search: ${submittedQuery}`
              : 'Search Notes'
            : 'Staged Drafts';

  if (bootLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="w-7 h-7 animate-spin" style={{ color: 'var(--mk-accent)' }} />
      </div>
    );
  }

  if (!connection || switchingInstance) {
    return (
      <ConnectInstanceView
        initialServerUrl={connection?.serverUrl ?? ''}
        onConnected={(nextConn) => {
          setConnection(nextConn);
          setSwitchingInstance(false);
          setActiveTab('home');
        }}
        onCancelSwitch={connection ? () => setSwitchingInstance(false) : undefined}
      />
    );
  }

  const maxNoteTextLength = connection.maxNoteTextLength || 3000;
  const activeUsername = me?.username || connection.username || 'user';
  const activeDisplayName = me?.name?.trim() || connection.userDisplayName || activeUsername;

  return (
    <div className="min-h-screen flex">
      {/* Sidebar */}
      <aside
        className="w-64 shrink-0 hidden md:flex flex-col p-4 sticky top-0 h-screen"
        style={{
          borderRight: '1px solid var(--mk-divider)',
          backgroundColor: 'var(--mk-header)',
        }}
      >
        <div className="flex items-center gap-2.5 px-2 mb-5">
          <MisskeyBrandMark size={32} />
          <div className="min-w-0">
            <div className="text-sm font-bold truncate" style={{ color: 'var(--mk-fg)' }}>
              {connection.instanceName || 'Misskey'}
            </div>
            <div className="text-[11px] font-mono truncate" style={{ color: 'var(--mk-fg-muted)' }}>
              {new URL(connection.serverOrigin).host}
              {connection.serverVersion ? ` · ${connection.serverVersion}` : ''}
            </div>
          </div>
        </div>

        <nav className="space-y-1 flex-1" aria-label="Primary Navigation">
          {(
            [
              { id: 'home', label: 'Home Timeline', icon: Home },
              { id: 'local', label: 'Local Timeline', icon: Globe },
              { id: 'notifications', label: 'Notifications', icon: Bell },
              { id: 'search', label: 'Search Notes', icon: Search },
              {
                id: 'drafts',
                label: `Staged Drafts${stagedDrafts.length > 0 ? ` (${stagedDrafts.length})` : ''}`,
                icon: FileEdit,
              },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleTabChange(item.id)}
                className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-semibold cursor-pointer border-0 text-left transition-colors"
                style={{
                  backgroundColor: active ? 'var(--mk-accent-soft)' : 'transparent',
                  color: active ? 'var(--mk-accent-deep)' : 'var(--mk-fg-secondary)',
                }}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div
          className="pt-3 mt-3 space-y-2"
          style={{ borderTop: '1px solid var(--mk-divider)' }}
        >
          <div
            className="px-3 py-2.5 rounded-xl"
            style={{
              backgroundColor: 'var(--mk-panel-subtle)',
              border: '1px solid var(--mk-divider)',
            }}
          >
            <div className="text-xs font-bold truncate" style={{ color: 'var(--mk-fg)' }}>
              {activeDisplayName}
            </div>
            <div className="text-[11px] font-mono truncate" style={{ color: 'var(--mk-fg-muted)' }}>
              @{activeUsername}
            </div>
            {me && (
              <div
                className="flex items-center gap-2.5 mt-1.5 text-[11px] tabular-nums"
                style={{ color: 'var(--mk-fg-secondary)' }}
              >
                <span>{me.notesCount ?? 0} notes</span>
                <span>{me.followersCount ?? 0} followers</span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => setSwitchingInstance(true)}
              className="mk-btn-subtle inline-flex items-center justify-center gap-1 px-2 py-2 rounded-xl text-xs font-medium cursor-pointer"
            >
              <SwitchCamera className="w-3.5 h-3.5" />
              Switch
            </button>
            <button
              type="button"
              onClick={() => void handleDisconnect()}
              className="mk-btn-subtle inline-flex items-center justify-center gap-1 px-2 py-2 rounded-xl text-xs font-medium cursor-pointer"
              style={{ color: 'var(--mk-love)' }}
            >
              <LogOut className="w-3.5 h-3.5" />
              Disconnect
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="mk-glass-header sticky top-0 z-20 px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <span className="md:hidden">
              <MisskeyBrandMark size={26} />
            </span>
            <h1 className="text-base font-bold m-0 truncate" style={{ color: 'var(--mk-fg)' }}>
              {activeFeedLabel}
            </h1>
          </div>

          <div className="flex items-center gap-2">
            {activeTab !== 'drafts' && (
              <button
                type="button"
                onClick={() => void loadActiveView(activeTab)}
                disabled={feedLoading}
                aria-label="Refresh feed"
                className="mk-btn-subtle inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${feedLoading ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Refresh</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setCopilotInitialMode('digest');
                setCopilotOpen(true);
              }}
              className="mk-btn-subtle inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer"
              style={{ color: 'var(--mk-accent-deep)' }}
              title="Open Fediverse Copilot (Alt+M)"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Copilot</span>
            </button>

            <button
              type="button"
              onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
              aria-label="Toggle color theme"
              className="mk-btn-subtle p-1.5 rounded-xl cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        {/* Compact mobile navigation bar */}
        <div
          className="flex md:hidden items-center gap-1 px-3 py-2 overflow-x-auto"
          style={{ borderBottom: '1px solid var(--mk-divider)' }}
        >
          {(
            [
              { id: 'home', label: 'Home' },
              { id: 'local', label: 'Local' },
              { id: 'notifications', label: 'Alerts' },
              { id: 'search', label: 'Search' },
              { id: 'drafts', label: `Drafts (${stagedDrafts.length})` },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => handleTabChange(item.id)}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold border-0 cursor-pointer shrink-0"
              style={{
                backgroundColor:
                  activeTab === item.id ? 'var(--mk-accent-soft)' : 'transparent',
                color: activeTab === item.id ? 'var(--mk-accent-deep)' : 'var(--mk-fg-secondary)',
              }}
            >
              {item.label}
            </button>
          ))}
        </div>

        <main className="w-full max-w-3xl mx-auto px-4 py-5 flex-1">
          <NoteComposerBar
            draft={composer}
            maxNoteTextLength={maxNoteTextLength}
            publishing={publishing}
            savingDraft={savingDraft}
            onChange={setComposer}
            onPublish={() => void handlePublishNote()}
            onSaveDraft={() => void handleSaveLocalDraft()}
            onOpenCopilotDraft={() => {
              setCopilotInitialMode('draft');
              setCopilotFocusedNote(composer.replyToNote);
              setCopilotOpen(true);
            }}
          />

          {actionBanner && (
            <div
              className="mb-4 px-3.5 py-2.5 rounded-xl text-xs font-semibold"
              style={{
                backgroundColor: 'var(--mk-mint-soft)',
                color: 'var(--mk-mint)',
                border: '1px solid color-mix(in srgb, var(--mk-mint) 35%, transparent)',
              }}
            >
              {actionBanner}
            </div>
          )}

          {feedError && (
            <div
              role="alert"
              className="mb-4 px-3.5 py-2.5 rounded-xl text-xs flex items-center gap-2"
              style={{
                backgroundColor: 'var(--mk-love-soft)',
                color: 'var(--mk-love)',
                border: '1px solid color-mix(in srgb, var(--mk-love) 35%, transparent)',
              }}
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{feedError}</span>
            </div>
          )}

          {activeTab === 'search' && (
            <form onSubmit={handleSearchSubmit} className="flex items-center gap-2 mb-4">
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search notes on your connected Misskey server…"
                className="mk-input flex-1 rounded-xl px-3.5 py-2.5 text-sm"
              />
              <button
                type="submit"
                disabled={!searchQuery.trim() || feedLoading}
                className="mk-btn-accent inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm border-0 cursor-pointer"
              >
                <Search className="w-4 h-4" />
                Search
              </button>
            </form>
          )}

          {activeTab === 'notifications' ? (
            <NotificationsView notifications={notifications} loading={feedLoading} />
          ) : activeTab === 'drafts' ? (
            <div className="space-y-3">
              {stagedDrafts.length === 0 ? (
                <div className="mk-glass-card rounded-2xl p-8 text-center">
                  <FileEdit
                    className="w-8 h-8 mx-auto mb-2"
                    style={{ color: 'var(--mk-fg-muted)' }}
                  />
                  <p className="text-sm font-medium m-0" style={{ color: 'var(--mk-fg)' }}>
                    No staged drafts yet
                  </p>
                  <p className="text-xs mt-1 m-0" style={{ color: 'var(--mk-fg-muted)' }}>
                    Drafts saved in the composer or staged via cross-app{' '}
                    <code className="font-mono">fediverse.create_draft</code> appear here for your
                    explicit review before publishing.
                  </p>
                </div>
              ) : (
                stagedDrafts.map((item) => (
                  <div key={item.id} className="mk-glass-card rounded-2xl p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold" style={{ color: 'var(--mk-accent-deep)' }}>
                        {item.visibility}
                        {item.localOnly ? ' · local only' : ''} ·{' '}
                        {item.source === 'integration' ? 'staged by integration' : 'saved by you'}
                      </span>
                      <time style={{ color: 'var(--mk-fg-muted)' }}>
                        {new Date(item.createdAt).toLocaleString()}
                      </time>
                    </div>
                    {item.cw && (
                      <div className="text-xs font-semibold" style={{ color: 'var(--mk-warn)' }}>
                        CW: {item.cw}
                      </div>
                    )}
                    <p className="text-sm m-0 whitespace-pre-wrap" style={{ color: 'var(--mk-fg)' }}>
                      {item.text}
                    </p>
                    <div className="flex items-center justify-end gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => void handleDeleteDraft(item.id)}
                        className="mk-btn-subtle inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs cursor-pointer"
                        style={{ color: 'var(--mk-love)' }}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setComposer({
                            text: item.text,
                            cw: item.cw ?? '',
                            cwEnabled: Boolean(item.cw),
                            visibility: item.visibility,
                            localOnly: item.localOnly,
                            visibleUserIdsRaw: '',
                            replyToNote: null,
                            fromCopilot: false,
                          });
                          setActiveTab('home');
                        }}
                        className="mk-btn-accent px-3 py-1.5 rounded-xl text-xs border-0 cursor-pointer"
                      >
                        Load into Composer
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {feedLoading && activeNotes.length === 0 ? (
                <div className="mk-glass-card rounded-2xl p-10 text-center">
                  <Loader2
                    className="w-6 h-6 animate-spin mx-auto mb-2"
                    style={{ color: 'var(--mk-accent)' }}
                  />
                  <p className="text-xs m-0" style={{ color: 'var(--mk-fg-muted)' }}>
                    Loading live notes from {connection.instanceName || connection.serverOrigin}…
                  </p>
                </div>
              ) : activeNotes.length === 0 ? (
                <div className="mk-glass-card rounded-2xl p-8 text-center">
                  <p className="text-sm font-medium m-0" style={{ color: 'var(--mk-fg)' }}>
                    {activeTab === 'search' && !submittedQuery
                      ? 'Enter keywords or a #hashtag to search your Misskey server.'
                      : 'No notes returned by the server for this view.'}
                  </p>
                </div>
              ) : (
                <>
                  {activeNotes.map((note) => (
                    <LiveNoteCard
                      key={note.id}
                      note={note}
                      serverOrigin={connection.serverOrigin}
                      proxyBaseUrl={connection.proxyBaseUrl}
                      onReact={handleReact}
                      onReply={(target) => {
                        setComposer((prev) => ({
                          ...prev,
                          replyToNote: target,
                        }));
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      onSelectHashtag={handleHashtagClick}
                      onAskCopilot={(target) => {
                        setCopilotFocusedNote(target);
                        setCopilotInitialMode('thread');
                        setCopilotOpen(true);
                      }}
                    />
                  ))}

                  <div className="pt-2 text-center">
                    <button
                      type="button"
                      disabled={loadingMore}
                      onClick={() => void loadActiveView(activeTab, { append: true })}
                      className="mk-btn-subtle inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer"
                    >
                      {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      {loadingMore ? 'Loading more…' : 'Load Older Notes'}
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </main>
      </div>

      <FediverseCopilotDrawer
        open={copilotOpen}
        initialMode={copilotInitialMode}
        onClose={() => setCopilotOpen(false)}
        notes={activeNotes}
        focusedNote={copilotFocusedNote}
        onClearFocusedNote={() => setCopilotFocusedNote(null)}
        instanceName={connection.instanceName}
        maxNoteTextLength={maxNoteTextLength}
        activeFeedLabel={activeFeedLabel}
        currentUsername={activeUsername}
        onLoadDraftToComposer={handleLoadCopilotDraft}
      />
    </div>
  );
};

function mergeNotesById(existing: readonly MisskeyNote[], incoming: readonly MisskeyNote[]): MisskeyNote[] {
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
