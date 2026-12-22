import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  ShieldAlert,
  Sparkles,
  Sun,
  SwitchCamera,
  Trash2,
  X,
} from 'lucide-react';
import {
  createMisskeyClient,
  type MisskeyNote,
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
import {
  createEmptyInstanceSessionState,
  EMPTY_COMPOSER,
  mergeNotesById,
  restoreStagedDraftToComposer,
  stageCopilotDraftToComposer,
  type ActiveTab,
  type InstanceSessionViewState,
} from '@/misskey/session-state';
import type { CopilotMode, SuggestedNoteDraft } from '@/nimi/fediverse-copilot';
import { abortAllActiveNimiOperations, attachPassiveNimiLifecycle } from '@/nimi/runtime';
import type {
  MisskeyHostConnectionInfo,
  MisskeyHostReconnectHint,
} from '@/nimi-elements';

function getInitialTheme(): 'light' | 'dark' {
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

function isAbortError(cause: unknown): boolean {
  return cause instanceof DOMException
    ? cause.name === 'AbortError'
    : cause instanceof Error && cause.name === 'AbortError';
}

export const App: React.FC = () => {
  const [theme, setTheme] = useState<'light' | 'dark'>(getInitialTheme);
  const [bootLoading, setBootLoading] = useState(true);
  const [connection, setConnection] = useState<MisskeyHostConnectionInfo | null>(null);
  const [reconnectHint, setReconnectHint] = useState<MisskeyHostReconnectHint | null>(null);
  const [sessionOnlyBannerDismissed, setSessionOnlyBannerDismissed] = useState(false);
  const [switchingInstance, setSwitchingInstance] = useState(false);

  const [view, setView] = useState<InstanceSessionViewState>(createEmptyInstanceSessionState);
  const [feedLoading, setFeedLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [copilotInitialMode, setCopilotInitialMode] = useState<CopilotMode>('digest');

  const sessionEpochRef = useRef(0);
  const feedAbortRef = useRef<AbortController | null>(null);
  const actionBannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const client = useMemo(
    () =>
      connection
        ? createMisskeyClient(connection.proxyBaseUrl, {
            connectionId: connection.connectionId,
          })
        : null,
    [connection],
  );

  const clearActionBannerTimer = useCallback(() => {
    if (actionBannerTimerRef.current !== null) {
      clearTimeout(actionBannerTimerRef.current);
      actionBannerTimerRef.current = null;
    }
  }, []);

  const showTransientBanner = useCallback(
    (message: string, durationMs = 3500) => {
      clearActionBannerTimer();
      setView((prev) => ({ ...prev, actionBanner: message }));
      actionBannerTimerRef.current = setTimeout(() => {
        actionBannerTimerRef.current = null;
        setView((prev) => ({ ...prev, actionBanner: null }));
      }, durationMs);
    },
    [clearActionBannerTimer],
  );

  const abortInFlightInstanceRequests = useCallback(() => {
    sessionEpochRef.current += 1;
    feedAbortRef.current?.abort();
    feedAbortRef.current = null;
    clearActionBannerTimer();
  }, [clearActionBannerTimer]);

  const resetInstanceState = useCallback(() => {
    abortInFlightInstanceRequests();
    abortAllActiveNimiOperations();
    setView(createEmptyInstanceSessionState());
    setFeedLoading(false);
    setLoadingMore(false);
    setPublishing(false);
    setSavingDraft(false);
    setSessionOnlyBannerDismissed(false);
  }, [abortInFlightInstanceRequests]);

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

  useEffect(() => () => abortInFlightInstanceRequests(), [abortInFlightInstanceRequests]);

  // Passively attach Nimi lifecycle listeners (NEVER prompts Nimi sign-in on startup).
  useEffect(() => {
    return attachPassiveNimiLifecycle({
      onAccountSessionCleared: () => {
        setView((prev) => ({
          ...prev,
          copilotOpen: false,
          copilotFocusedNote: null,
        }));
      },
    });
  }, []);

  // Global Alt+M shortcut to open/close Fediverse Copilot drawer on demand.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'm') {
        if (!connection || switchingInstance) return;
        event.preventDefault();
        setView((prev) => ({ ...prev, copilotOpen: !prev.copilotOpen }));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [connection, switchingInstance]);

  // Restore persisted connection (or reconnect hint) on startup.
  useEffect(() => {
    let active = true;
    const loadConnection = async () => {
      try {
        const host = window.misskeyNimiHost;
        if (host) {
          const [saved, hint] = await Promise.all([
            host.getConnection(),
            host.getReconnectHint ? host.getReconnectHint().catch(() => null) : Promise.resolve(null),
          ]);
          if (active) {
            if (saved) {
              setConnection(saved);
              setReconnectHint(null);
            } else if (hint) {
              setReconnectHint(hint);
            }
          }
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
    const capturedEpoch = sessionEpochRef.current;
    try {
      const list = await window.misskeyNimiHost.listDrafts();
      if (sessionEpochRef.current !== capturedEpoch) return;
      setView((prev) => ({ ...prev, stagedDrafts: list }));
    } catch {
      // Ignore transient draft read errors
    }
  }, [connection]);

  const loadActiveView = useCallback(
    async (
      tab: ActiveTab,
      opts?: { readonly queryOverride?: string; readonly append?: boolean },
    ) => {
      if (!client) return;
      const append = Boolean(opts?.append);
      feedAbortRef.current?.abort();
      const controller = new AbortController();
      feedAbortRef.current = controller;
      const capturedEpoch = sessionEpochRef.current;

      if (append) {
        setLoadingMore(true);
      } else {
        setFeedLoading(true);
      }
      setView((prev) => ({ ...prev, feedError: null }));

      try {
        if (tab === 'home') {
          const untilId =
            append && view.homeNotes.length > 0
              ? view.homeNotes[view.homeNotes.length - 1]?.id
              : undefined;
          const items = await client.getHomeTimeline({
            limit: 25,
            untilId,
            signal: controller.signal,
          });
          if (controller.signal.aborted || sessionEpochRef.current !== capturedEpoch) return;
          setView((prev) => ({
            ...prev,
            homeNotes: append ? mergeNotesById(prev.homeNotes, items) : items,
          }));
        } else if (tab === 'local') {
          const untilId =
            append && view.localNotes.length > 0
              ? view.localNotes[view.localNotes.length - 1]?.id
              : undefined;
          const items = await client.getLocalTimeline({
            limit: 25,
            untilId,
            signal: controller.signal,
          });
          if (controller.signal.aborted || sessionEpochRef.current !== capturedEpoch) return;
          setView((prev) => ({
            ...prev,
            localNotes: append ? mergeNotesById(prev.localNotes, items) : items,
          }));
        } else if (tab === 'notifications') {
          const untilId =
            append && view.notifications.length > 0
              ? view.notifications[view.notifications.length - 1]?.id
              : undefined;
          const items = await client.getNotifications({
            limit: 30,
            untilId,
            signal: controller.signal,
          });
          if (controller.signal.aborted || sessionEpochRef.current !== capturedEpoch) return;
          setView((prev) => ({
            ...prev,
            notifications: append ? [...prev.notifications, ...items] : items,
          }));
        } else if (tab === 'search') {
          const query = (opts?.queryOverride ?? view.submittedQuery).trim();
          if (!query) {
            setView((prev) => ({ ...prev, searchNotes: [] }));
            return;
          }
          const offset = append ? view.searchNotes.length : 0;
          const items = await client.searchNotes({
            query,
            limit: 25,
            offset,
            signal: controller.signal,
          });
          if (controller.signal.aborted || sessionEpochRef.current !== capturedEpoch) return;
          setView((prev) => ({
            ...prev,
            searchNotes: append ? mergeNotesById(prev.searchNotes, items) : items,
          }));
        } else if (tab === 'drafts') {
          await refreshDrafts();
        }
      } catch (cause) {
        if (
          controller.signal.aborted ||
          sessionEpochRef.current !== capturedEpoch ||
          isAbortError(cause)
        ) {
          return;
        }
        setView((prev) => ({
          ...prev,
          feedError: cause instanceof Error ? cause.message : String(cause),
        }));
      } finally {
        if (sessionEpochRef.current === capturedEpoch) {
          setFeedLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [
      client,
      refreshDrafts,
      view.homeNotes,
      view.localNotes,
      view.notifications,
      view.searchNotes.length,
      view.submittedQuery,
    ],
  );

  // Load account details, Home timeline, and staged drafts when connected.
  useEffect(() => {
    if (!client || !connection) {
      resetInstanceState();
      return;
    }

    const controller = new AbortController();
    feedAbortRef.current?.abort();
    feedAbortRef.current = controller;
    const capturedEpoch = sessionEpochRef.current;

    setFeedLoading(true);
    setView((prev) => ({ ...prev, feedError: null }));

    void Promise.all([
      client.getMe({ signal: controller.signal }).catch(() => null),
      client.getHomeTimeline({ limit: 25, signal: controller.signal }),
      window.misskeyNimiHost?.listDrafts().catch(() => []),
    ])
      .then(([profile, timeline, drafts]) => {
        if (controller.signal.aborted || sessionEpochRef.current !== capturedEpoch) return;
        setView((prev) => ({
          ...prev,
          me: profile,
          homeNotes: timeline,
          stagedDrafts: drafts ?? [],
        }));
      })
      .catch((cause) => {
        if (
          controller.signal.aborted ||
          sessionEpochRef.current !== capturedEpoch ||
          isAbortError(cause)
        ) {
          return;
        }
        setView((prev) => ({
          ...prev,
          feedError: cause instanceof Error ? cause.message : String(cause),
        }));
      })
      .finally(() => {
        if (!controller.signal.aborted && sessionEpochRef.current === capturedEpoch) {
          setFeedLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [client, connection, resetInstanceState]);

  const handleTabChange = (next: ActiveTab) => {
    setView((prev) => ({ ...prev, activeTab: next, feedError: null }));
    if (next === 'home' && view.homeNotes.length === 0) {
      void loadActiveView('home');
    } else if (next === 'local' && view.localNotes.length === 0) {
      void loadActiveView('local');
    } else if (next === 'notifications' && view.notifications.length === 0) {
      void loadActiveView('notifications');
    } else if (next === 'drafts') {
      void refreshDrafts();
    }
  };

  const handlePublishNote = async () => {
    if (!client || !view.composer.text.trim()) return;
    const capturedEpoch = sessionEpochRef.current;
    setPublishing(true);
    setView((prev) => ({ ...prev, feedError: null, actionBanner: null }));

    try {
      const visibleUserIds =
        view.composer.visibility === 'specified'
          ? view.composer.visibleUserIdsRaw
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined;

      const { createdNote } = await client.createNote({
        text: view.composer.text.trim(),
        cw: view.composer.cwEnabled && view.composer.cw.trim() ? view.composer.cw.trim() : null,
        visibility: view.composer.visibility,
        localOnly: view.composer.localOnly,
        replyId: view.composer.replyToNote?.id ?? view.composer.replyId ?? null,
        visibleUserIds,
      });

      if (sessionEpochRef.current !== capturedEpoch) return;

      const wasPublic = view.composer.visibility === 'public';
      setView((prev) => ({
        ...prev,
        homeNotes: [createdNote, ...prev.homeNotes.filter((n) => n.id !== createdNote.id)],
        localNotes:
          wasPublic && prev.localNotes.length > 0
            ? [createdNote, ...prev.localNotes.filter((n) => n.id !== createdNote.id)]
            : prev.localNotes,
        composer: { ...EMPTY_COMPOSER },
      }));
      showTransientBanner(
        `Note published to ${connection?.instanceName || connection?.serverOrigin}.`,
      );
    } catch (cause) {
      if (sessionEpochRef.current !== capturedEpoch) return;
      setView((prev) => ({
        ...prev,
        feedError: cause instanceof Error ? cause.message : String(cause),
      }));
    } finally {
      if (sessionEpochRef.current === capturedEpoch) {
        setPublishing(false);
      }
    }
  };

  const handleSaveLocalDraft = async () => {
    if (!window.misskeyNimiHost || !view.composer.text.trim()) return;
    const capturedEpoch = sessionEpochRef.current;
    setSavingDraft(true);
    setView((prev) => ({ ...prev, feedError: null }));
    try {
      await window.misskeyNimiHost.saveDraft({
        text: view.composer.text.trim(),
        cw: view.composer.cwEnabled && view.composer.cw.trim() ? view.composer.cw.trim() : null,
        visibility: view.composer.visibility,
        localOnly: view.composer.localOnly,
        replyId: view.composer.replyToNote?.id ?? view.composer.replyId ?? null,
      });
      if (sessionEpochRef.current !== capturedEpoch) return;
      await refreshDrafts();
      showTransientBanner('Draft staged locally (not published to server).', 3000);
    } catch (cause) {
      if (sessionEpochRef.current !== capturedEpoch) return;
      setView((prev) => ({
        ...prev,
        feedError: cause instanceof Error ? cause.message : String(cause),
      }));
    } finally {
      if (sessionEpochRef.current === capturedEpoch) {
        setSavingDraft(false);
      }
    }
  };

  const handleDeleteDraft = async (draftId: string) => {
    if (!window.misskeyNimiHost) return;
    await window.misskeyNimiHost.deleteDraft({ id: draftId });
    await refreshDrafts();
  };

  const handleReact = async (noteId: string, reaction: string, alreadyMine: boolean) => {
    if (!client) return;
    const capturedEpoch = sessionEpochRef.current;
    setView((prev) => ({ ...prev, feedError: null }));
    try {
      if (alreadyMine) {
        await client.deleteReaction(noteId);
      } else {
        await client.createReaction(noteId, reaction);
      }
      if (sessionEpochRef.current !== capturedEpoch) return;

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

      setView((prev) => ({
        ...prev,
        homeNotes: updateList(prev.homeNotes),
        localNotes: updateList(prev.localNotes),
        searchNotes: updateList(prev.searchNotes),
      }));
    } catch (cause) {
      if (sessionEpochRef.current !== capturedEpoch) return;
      setView((prev) => ({
        ...prev,
        feedError: cause instanceof Error ? cause.message : String(cause),
      }));
    }
  };

  const handleSearchSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const q = view.searchQuery.trim();
    if (!q) return;
    setView((prev) => ({ ...prev, submittedQuery: q, activeTab: 'search' }));
    void loadActiveView('search', { queryOverride: q });
  };

  const handleHashtagClick = (tag: string) => {
    const query = `#${tag}`;
    setView((prev) => ({
      ...prev,
      searchQuery: query,
      submittedQuery: query,
      activeTab: 'search',
    }));
    void loadActiveView('search', { queryOverride: query });
  };

  const handleDisconnect = async () => {
    resetInstanceState();
    setConnection(null);
    setReconnectHint(null);
    setSwitchingInstance(false);
    await window.misskeyNimiHost?.disconnect();
  };

  const handleConnected = (nextConn: MisskeyHostConnectionInfo) => {
    resetInstanceState();
    setReconnectHint(null);
    setConnection(nextConn);
    setSwitchingInstance(false);
  };

  const handleComposerChange = (next: ComposerDraftState) => {
    setView((prev) => ({ ...prev, composer: next }));
  };

  const handleLoadCopilotDraft = (suggested: SuggestedNoteDraft) => {
    setView((prev) => ({
      ...prev,
      composer: stageCopilotDraftToComposer(prev.composer, suggested),
    }));
  };

  const activeNotes: readonly MisskeyNote[] =
    view.activeTab === 'local'
      ? view.localNotes
      : view.activeTab === 'search'
        ? view.searchNotes
        : view.homeNotes;

  const activeFeedLabel =
    view.activeTab === 'home'
      ? 'Home Timeline'
      : view.activeTab === 'local'
        ? 'Local Timeline'
        : view.activeTab === 'notifications'
          ? 'Notifications'
          : view.activeTab === 'search'
            ? view.submittedQuery
              ? `Search: ${view.submittedQuery}`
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
        initialServerUrl={connection?.serverUrl ?? reconnectHint?.serverUrl ?? ''}
        reconnectHint={!connection ? reconnectHint : null}
        onConnected={handleConnected}
        onCancelSwitch={connection ? () => setSwitchingInstance(false) : undefined}
      />
    );
  }

  const maxNoteTextLength = connection.maxNoteTextLength || 3000;
  const activeUsername = view.me?.username || connection.username || 'user';
  const activeDisplayName =
    view.me?.name?.trim() || connection.userDisplayName || activeUsername;

  return (
    <div key={connection.connectionId} className="min-h-screen flex">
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
                label: `Staged Drafts${view.stagedDrafts.length > 0 ? ` (${view.stagedDrafts.length})` : ''}`,
                icon: FileEdit,
              },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = view.activeTab === item.id;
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
            {view.me && (
              <div
                className="flex items-center gap-2.5 mt-1.5 text-[11px] tabular-nums"
                style={{ color: 'var(--mk-fg-secondary)' }}
              >
                <span>{view.me.notesCount ?? 0} notes</span>
                <span>{view.me.followersCount ?? 0} followers</span>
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
            {view.activeTab !== 'drafts' && (
              <button
                type="button"
                onClick={() => void loadActiveView(view.activeTab)}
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
                setView((prev) => ({ ...prev, copilotOpen: true }));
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
              { id: 'drafts', label: `Drafts (${view.stagedDrafts.length})` },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => handleTabChange(item.id)}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold border-0 cursor-pointer shrink-0"
              style={{
                backgroundColor:
                  view.activeTab === item.id ? 'var(--mk-accent-soft)' : 'transparent',
                color:
                  view.activeTab === item.id ? 'var(--mk-accent-deep)' : 'var(--mk-fg-secondary)',
              }}
            >
              {item.label}
            </button>
          ))}
        </div>

        <main className="w-full max-w-3xl mx-auto px-4 py-5 flex-1">
          {connection.sessionOnly && !sessionOnlyBannerDismissed && (
            <div
              role="status"
              className="mb-4 px-3.5 py-2.5 rounded-xl text-xs flex items-center justify-between gap-2"
              style={{
                backgroundColor: 'var(--mk-warn-soft)',
                color: 'var(--mk-warn)',
                border: '1px solid color-mix(in srgb, var(--mk-warn) 35%, transparent)',
              }}
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>
                  OS credential encryption is unavailable — your Misskey API token is kept in
                  session-only memory and was not written to disk.
                </span>
              </span>
              <button
                type="button"
                onClick={() => setSessionOnlyBannerDismissed(true)}
                aria-label="Dismiss session-only notice"
                className="p-0.5 rounded cursor-pointer border-0 bg-transparent shrink-0"
                style={{ color: 'var(--mk-warn)' }}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <NoteComposerBar
            draft={view.composer}
            maxNoteTextLength={maxNoteTextLength}
            publishing={publishing}
            savingDraft={savingDraft}
            onChange={handleComposerChange}
            onPublish={() => void handlePublishNote()}
            onSaveDraft={() => void handleSaveLocalDraft()}
            onOpenCopilotDraft={() => {
              setCopilotInitialMode('draft');
              setView((prev) => ({
                ...prev,
                copilotFocusedNote: prev.composer.replyToNote,
                copilotOpen: true,
              }));
            }}
          />

          {view.actionBanner && (
            <div
              className="mb-4 px-3.5 py-2.5 rounded-xl text-xs font-semibold"
              style={{
                backgroundColor: 'var(--mk-mint-soft)',
                color: 'var(--mk-mint)',
                border: '1px solid color-mix(in srgb, var(--mk-mint) 35%, transparent)',
              }}
            >
              {view.actionBanner}
            </div>
          )}

          {view.feedError && (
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
              <span>{view.feedError}</span>
            </div>
          )}

          {view.activeTab === 'search' && (
            <form onSubmit={handleSearchSubmit} className="flex items-center gap-2 mb-4">
              <input
                type="search"
                value={view.searchQuery}
                onChange={(e) => setView((prev) => ({ ...prev, searchQuery: e.target.value }))}
                placeholder="Search notes on your connected Misskey server…"
                className="mk-input flex-1 rounded-xl px-3.5 py-2.5 text-sm"
              />
              <button
                type="submit"
                disabled={!view.searchQuery.trim() || feedLoading}
                className="mk-btn-accent inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm border-0 cursor-pointer"
              >
                <Search className="w-4 h-4" />
                Search
              </button>
            </form>
          )}

          {view.activeTab === 'notifications' ? (
            <NotificationsView notifications={view.notifications} loading={feedLoading} />
          ) : view.activeTab === 'drafts' ? (
            <div className="space-y-3">
              {view.stagedDrafts.length === 0 ? (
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
                view.stagedDrafts.map((item) => (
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
                          setView((prev) => ({
                            ...prev,
                            composer: restoreStagedDraftToComposer(item),
                            activeTab: 'home',
                          }));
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
                    {view.activeTab === 'search' && !view.submittedQuery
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
                        setView((prev) => ({
                          ...prev,
                          composer: {
                            ...prev.composer,
                            replyToNote: target,
                            replyId: target.id,
                          },
                        }));
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      onSelectHashtag={handleHashtagClick}
                      onAskCopilot={(target) => {
                        setCopilotInitialMode('thread');
                        setView((prev) => ({
                          ...prev,
                          copilotFocusedNote: target,
                          copilotOpen: true,
                        }));
                      }}
                    />
                  ))}

                  <div className="pt-2 text-center">
                    <button
                      type="button"
                      disabled={loadingMore}
                      onClick={() => void loadActiveView(view.activeTab, { append: true })}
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
        key={connection.connectionId}
        open={view.copilotOpen}
        initialMode={copilotInitialMode}
        onClose={() => setView((prev) => ({ ...prev, copilotOpen: false }))}
        notes={activeNotes}
        focusedNote={view.copilotFocusedNote}
        onClearFocusedNote={() => setView((prev) => ({ ...prev, copilotFocusedNote: null }))}
        instanceName={connection.instanceName}
        maxNoteTextLength={maxNoteTextLength}
        activeFeedLabel={activeFeedLabel}
        currentUsername={activeUsername}
        onLoadDraftToComposer={handleLoadCopilotDraft}
      />
    </div>
  );
};
