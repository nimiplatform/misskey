import type {
  NimiModelPillIntrinsicProps,
  NimiShellIntrinsicProps,
} from '@nimiplatform/app-shell';
import type { MisskeyNoteVisibility } from '@/api/misskey-client';

export type MisskeyReconnectReason =
  | 'legacy-plaintext-purged'
  | 'encryption-unavailable'
  | 'session-only-reconnect';

export interface MisskeyHostReconnectHint {
  readonly serverUrl: string;
  readonly instanceName: string | null;
  readonly username: string | null;
  readonly reason: MisskeyReconnectReason;
}

export interface MisskeyHostConnectionInfo {
  readonly serverUrl: string;
  readonly serverOrigin: string;
  readonly instanceName: string | null;
  readonly serverVersion: string | null;
  readonly maxNoteTextLength: number;
  readonly userId: string | null;
  readonly username: string | null;
  readonly userDisplayName: string | null;
  readonly avatarUrl: string | null;
  readonly connectedAt: string;
  readonly connectionId: string;
  readonly sessionOnly: boolean;
  readonly proxyBaseUrl: string;
}

export interface MisskeyHostVerifiedInfo {
  readonly serverUrl: string;
  readonly serverOrigin: string;
  readonly instanceName: string | null;
  readonly serverVersion: string | null;
  readonly maxNoteTextLength: number;
  readonly userId: string;
  readonly username: string;
  readonly userDisplayName: string | null;
  readonly avatarUrl: string | null;
}

export interface MisskeyHostDraft {
  readonly id: string;
  readonly serverOrigin: string;
  readonly userId: string | null;
  readonly text: string;
  readonly cw: string | null;
  readonly visibility: MisskeyNoteVisibility;
  readonly localOnly: boolean;
  readonly replyId: string | null;
  readonly createdAt: string;
  readonly source: 'user' | 'integration';
}

export interface MisskeyNimiHostBridge {
  readonly getConnection: () => Promise<MisskeyHostConnectionInfo | null>;
  readonly getReconnectHint?: () => Promise<MisskeyHostReconnectHint | null>;
  readonly testConnection: (payload: {
    readonly serverUrl: string;
    readonly apiToken: string;
  }) => Promise<MisskeyHostVerifiedInfo>;
  readonly connect: (payload: {
    readonly serverUrl: string;
    readonly apiToken: string;
  }) => Promise<MisskeyHostConnectionInfo>;
  readonly disconnect: () => Promise<{ readonly ok: boolean }>;
  readonly listDrafts: () => Promise<readonly MisskeyHostDraft[]>;
  readonly saveDraft: (payload: {
    readonly text: string;
    readonly cw?: string | null;
    readonly visibility?: MisskeyNoteVisibility;
    readonly localOnly?: boolean;
    readonly replyId?: string | null;
  }) => Promise<MisskeyHostDraft>;
  readonly deleteDraft: (payload: { readonly id: string }) => Promise<{ readonly ok: boolean }>;
}

declare global {
  const __NIMI_APP_SHELL_BOOTSTRAP__: unknown;

  interface Window {
    readonly misskeyNimiHost?: MisskeyNimiHostBridge;
  }
}

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'nimi-shell': NimiShellIntrinsicProps;
      'nimi-model-pill': NimiModelPillIntrinsicProps;
    }
  }
}

export {};
