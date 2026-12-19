import React from 'react';
import {
  AtSign,
  Bell,
  Heart,
  MessageCircle,
  Repeat2,
  UserPlus,
} from 'lucide-react';
import { formatUserHandle, type MisskeyNotification } from '@/api/misskey-client';

interface NotificationsViewProps {
  readonly notifications: readonly MisskeyNotification[];
  readonly loading: boolean;
  readonly onReplyToNote?: (noteId: string) => void;
}

function notificationMeta(item: MisskeyNotification): {
  readonly icon: React.ReactNode;
  readonly label: string;
} {
  switch (item.type) {
    case 'reaction':
      return {
        icon: <Heart className="w-4 h-4" style={{ color: 'var(--mk-love)' }} />,
        label: `reacted ${item.reaction || ''} to your note`,
      };
    case 'reply':
      return {
        icon: <MessageCircle className="w-4 h-4" style={{ color: 'var(--mk-accent)' }} />,
        label: 'replied to your note',
      };
    case 'mention':
      return {
        icon: <AtSign className="w-4 h-4" style={{ color: 'var(--mk-link)' }} />,
        label: 'mentioned you',
      };
    case 'renote':
    case 'quote':
      return {
        icon: <Repeat2 className="w-4 h-4" style={{ color: 'var(--mk-mint)' }} />,
        label: item.type === 'quote' ? 'quoted your note' : 'renoted your note',
      };
    case 'follow':
    case 'receiveFollowRequest':
    case 'followRequestAccepted':
      return {
        icon: <UserPlus className="w-4 h-4" style={{ color: 'var(--mk-accent-deep)' }} />,
        label:
          item.type === 'receiveFollowRequest'
            ? 'sent a follow request'
            : item.type === 'followRequestAccepted'
              ? 'accepted your follow request'
              : 'followed you',
      };
    default:
      return {
        icon: <Bell className="w-4 h-4" style={{ color: 'var(--mk-fg-muted)' }} />,
        label: item.type,
      };
  }
}

export const NotificationsView: React.FC<NotificationsViewProps> = ({
  notifications,
  loading,
}) => {
  if (!loading && notifications.length === 0) {
    return (
      <div className="mk-glass-card rounded-2xl p-8 text-center">
        <Bell className="w-8 h-8 mx-auto mb-2" style={{ color: 'var(--mk-fg-muted)' }} />
        <p className="text-sm font-medium m-0" style={{ color: 'var(--mk-fg)' }}>
          No notifications returned by your Misskey instance
        </p>
        <p className="text-xs mt-1 m-0" style={{ color: 'var(--mk-fg-muted)' }}>
          Mentions, replies, reactions, renotes, and follows from your server appear here.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {notifications.map((item) => {
        const meta = notificationMeta(item);
        const actorName = item.user?.name?.trim() || item.user?.username || 'Someone';
        const actorHandle = item.user ? formatUserHandle(item.user) : '';
        return (
          <div key={item.id} className="mk-glass-card rounded-2xl p-3.5 flex items-start gap-3">
            <div
              className="w-8 h-8 rounded-full shrink-0 flex items-center justify-center"
              style={{ backgroundColor: 'var(--mk-panel-subtle)' }}
            >
              {meta.icon}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="text-sm">
                  <strong style={{ color: 'var(--mk-fg)' }}>{actorName}</strong>{' '}
                  {actorHandle && (
                    <span className="text-xs font-mono" style={{ color: 'var(--mk-fg-muted)' }}>
                      {actorHandle}
                    </span>
                  )}{' '}
                  <span style={{ color: 'var(--mk-fg-secondary)' }}>{meta.label}</span>
                </div>
                <time
                  dateTime={item.createdAt}
                  className="text-xs tabular-nums"
                  style={{ color: 'var(--mk-fg-muted)' }}
                >
                  {new Date(item.createdAt).toLocaleString()}
                </time>
              </div>
              {item.note?.text && (
                <p
                  className="mt-1.5 mb-0 text-xs leading-relaxed p-2.5 rounded-xl"
                  style={{
                    backgroundColor: 'var(--mk-panel-subtle)',
                    color: 'var(--mk-fg-secondary)',
                  }}
                >
                  {item.note.text}
                </p>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};
