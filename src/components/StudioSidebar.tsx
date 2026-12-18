import React from 'react';
import {
  Archive,
  Bookmark,
  Clock,
  Home,
  Monitor,
  Moon,
  Radio,
  Sparkles,
  Sun,
} from 'lucide-react';
import type { MisskeyProfile, StudioTab, ThemePreference } from '@/misskey/types';
import { MisskeyBrandMark } from './MisskeyBrandMark';

interface StudioSidebarProps {
  readonly activeTab: StudioTab;
  readonly onSelectTab: (tab: StudioTab) => void;
  readonly onOpenAiDrawer: () => void;
  readonly onOpenPortability: () => void;
  readonly publishedCount: number;
  readonly antennasCount: number;
  readonly clipsCount: number;
  readonly draftsCount: number;
  readonly profile: MisskeyProfile;
  readonly themePreference: ThemePreference;
  readonly onChangeTheme: (theme: ThemePreference) => void;
}

export function StudioSidebar({
  activeTab,
  onSelectTab,
  onOpenAiDrawer,
  onOpenPortability,
  publishedCount,
  antennasCount,
  clipsCount,
  draftsCount,
  profile,
  themePreference,
  onChangeTheme,
}: StudioSidebarProps) {
  const navItems: readonly {
    readonly id: StudioTab;
    readonly label: string;
    readonly testId: string;
    readonly icon: React.ReactNode;
    readonly count: number;
  }[] = [
    {
      id: 'home',
      label: 'Home',
      testId: 'mk-nav-home',
      icon: <Home className="h-4 w-4" />,
      count: publishedCount,
    },
    {
      id: 'antennas',
      label: 'Antennas',
      testId: 'mk-nav-antennas',
      icon: <Radio className="h-4 w-4" />,
      count: antennasCount,
    },
    {
      id: 'clips',
      label: 'Clips',
      testId: 'mk-nav-clips',
      icon: <Bookmark className="h-4 w-4" />,
      count: clipsCount,
    },
    {
      id: 'drafts',
      label: 'Scheduled & Drafts',
      testId: 'mk-nav-drafts',
      icon: <Clock className="h-4 w-4" />,
      count: draftsCount,
    },
  ];

  return (
    <aside className="mk-glass-card flex flex-col justify-between gap-4 rounded-3xl p-4 lg:sticky lg:top-4 lg:h-[calc(100vh-2rem)]">
      <div className="space-y-5">
        {/* Brand Header */}
        <div className="flex items-center gap-3 px-1">
          <MisskeyBrandMark size={38} />
          <div className="min-w-0">
            <div className="font-bold text-base tracking-tight leading-tight">
              Misskey
            </div>
            <div
              className="text-[11px] font-medium truncate"
              style={{ color: 'var(--mk-fg-muted)' }}
            >
              Local Fediverse Studio
            </div>
          </div>
        </div>

        {/* Navigation Links */}
        <nav aria-label="Primary timelines" className="space-y-1">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={item.testId}
                onClick={() => onSelectTab(item.id)}
                className="flex w-full items-center justify-between gap-2 rounded-2xl px-3 py-2.5 text-sm font-semibold transition-all cursor-pointer"
                style={{
                  backgroundColor: active ? 'var(--mk-accent-soft)' : 'transparent',
                  color: active ? 'var(--mk-accent-deep)' : 'var(--mk-fg-secondary)',
                }}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  {item.icon}
                  <span className="truncate">{item.label}</span>
                </span>
                <span
                  className="rounded-full px-2 py-0.5 text-[11px] tabular-nums"
                  style={{
                    backgroundColor: active
                      ? 'var(--mk-accent)'
                      : 'var(--mk-panel-subtle)',
                    color: active ? 'var(--mk-fg-on-accent)' : 'var(--mk-fg-muted)',
                  }}
                >
                  {item.count}
                </span>
              </button>
            );
          })}
        </nav>

        {/* Studio Tools */}
        <div className="space-y-2 pt-1">
          <button
            type="button"
            data-testid="mk-open-ai-btn"
            onClick={onOpenAiDrawer}
            className="mk-btn-accent flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-2.5 text-sm cursor-pointer"
          >
            <Sparkles className="h-4 w-4" />
            AI Fediverse Studio
          </button>

          <button
            type="button"
            onClick={onOpenPortability}
            className="mk-btn-subtle flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-2 text-xs font-semibold cursor-pointer"
          >
            <Archive className="h-3.5 w-3.5" />
            Export / Import Archive
          </button>
        </div>
      </div>

      {/* Bottom Theme & Local Profile */}
      <div className="space-y-3 pt-3" style={{ borderTop: '1px solid var(--mk-divider)' }}>
        <div
          className="flex items-center justify-between rounded-xl p-1"
          style={{
            backgroundColor: 'var(--mk-panel-subtle)',
            border: '1px solid var(--mk-divider)',
          }}
          role="group"
          aria-label="Surface tone preference"
        >
          {(
            [
              { value: 'auto', label: 'Auto', icon: <Monitor className="h-3.5 w-3.5" /> },
              { value: 'light', label: 'Light', icon: <Sun className="h-3.5 w-3.5" /> },
              { value: 'dark', label: 'Dark', icon: <Moon className="h-3.5 w-3.5" /> },
            ] as const
          ).map((opt) => {
            const selected = themePreference === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => onChangeTheme(opt.value)}
                aria-pressed={selected}
                className="flex flex-1 items-center justify-center gap-1 rounded-lg py-1 text-[11px] font-semibold transition-colors cursor-pointer"
                style={{
                  backgroundColor: selected ? 'var(--mk-panel-solid)' : 'transparent',
                  color: selected ? 'var(--mk-accent-deep)' : 'var(--mk-fg-muted)',
                }}
              >
                {opt.icon}
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2.5 px-1">
          <div
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-base"
            style={{ backgroundColor: profile.avatarBg, color: '#ffffff' }}
            aria-hidden="true"
          >
            {profile.avatarEmoji}
          </div>
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold">{profile.displayName}</div>
            <div
              className="truncate text-[11px]"
              style={{ color: 'var(--mk-fg-muted)' }}
            >
              {profile.handle}
            </div>
          </div>
        </div>
      </div>
    </aside>
  );
}
