import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  PlugZap,
  Server,
  ShieldCheck,
} from 'lucide-react';
import { MisskeyBrandMark } from './MisskeyBrandMark';
import type {
  MisskeyHostConnectionInfo,
  MisskeyHostReconnectHint,
  MisskeyHostVerifiedInfo,
} from '@/nimi-elements';

interface ConnectInstanceViewProps {
  readonly initialServerUrl?: string;
  readonly reconnectHint?: MisskeyHostReconnectHint | null;
  readonly onConnected: (connection: MisskeyHostConnectionInfo) => void;
  readonly onCancelSwitch?: () => void;
}

function formatReconnectNotice(hint: MisskeyHostReconnectHint): string {
  switch (hint.reason) {
    case 'legacy-plaintext-purged':
      return 'A previously stored unencrypted API token was removed for security. Re-enter your Misskey API token to reconnect.';
    case 'encryption-unavailable':
      return 'Your saved API token could not be decrypted because OS credential encryption is unavailable. Re-enter your token to connect for this session.';
    case 'session-only-reconnect':
      return 'Your previous connection was session-only (API token was not written to disk). Re-enter your Misskey API token to reconnect.';
  }
}

export const ConnectInstanceView: React.FC<ConnectInstanceViewProps> = ({
  initialServerUrl = '',
  reconnectHint = null,
  onConnected,
  onCancelSwitch,
}) => {
  const [serverUrl, setServerUrl] = useState(initialServerUrl || reconnectHint?.serverUrl || '');
  const [apiToken, setApiToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [testing, setTesting] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [verified, setVerified] = useState<MisskeyHostVerifiedInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  const hostBridge = window.misskeyNimiHost;
  const busy = testing || connecting;

  const extractError = (cause: unknown): string => {
    if (cause instanceof Error) {
      return cause.message.replace(
        /^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/u,
        '',
      );
    }
    return String(cause);
  };

  const handleTest = async () => {
    setError(null);
    setVerified(null);
    if (!hostBridge) {
      setError('Desktop companion bridge is unavailable outside the native Electron runtime.');
      return;
    }
    if (!serverUrl.trim() || !apiToken.trim()) {
      setError('Enter both your Misskey instance URL and API token.');
      return;
    }

    setTesting(true);
    try {
      const result = await hostBridge.testConnection({
        serverUrl: serverUrl.trim(),
        apiToken: apiToken.trim(),
      });
      setVerified(result);
    } catch (cause) {
      setError(extractError(cause));
    } finally {
      setTesting(false);
    }
  };

  const handleConnect = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!hostBridge) {
      setError('Desktop companion bridge is unavailable outside the native Electron runtime.');
      return;
    }
    if (!serverUrl.trim() || !apiToken.trim()) {
      setError('Enter both your Misskey instance URL and API token.');
      return;
    }

    setConnecting(true);
    try {
      const connection = await hostBridge.connect({
        serverUrl: serverUrl.trim(),
        apiToken: apiToken.trim(),
      });
      setApiToken('');
      onConnected(connection);
    } catch (cause) {
      setError(extractError(cause));
    } finally {
      setConnecting(false);
    }
  };

  return (
    <div className="min-h-screen w-full flex items-center justify-center p-6">
      <div className="mk-glass-card rounded-2xl w-full max-w-lg p-7">
        <div className="flex items-center gap-3.5 mb-5">
          <MisskeyBrandMark size={42} />
          <div>
            <h1 className="text-xl font-bold tracking-tight m-0" style={{ color: 'var(--mk-fg)' }}>
              Connect to Your Misskey Instance
            </h1>
            <p className="text-sm m-0 mt-0.5" style={{ color: 'var(--mk-fg-secondary)' }}>
              Real Fediverse companion for Misskey, Sharkey &amp; Firefish over{' '}
              <code className="font-mono text-xs">/api/*</code>
            </p>
          </div>
        </div>

        <form onSubmit={handleConnect} className="space-y-4">
          {reconnectHint && (
            <div
              role="status"
              className="flex items-start gap-2.5 p-3 rounded-xl text-xs"
              style={{
                backgroundColor: 'var(--mk-warn-soft)',
                color: 'var(--mk-warn)',
                border: '1px solid color-mix(in srgb, var(--mk-warn) 35%, transparent)',
              }}
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="leading-relaxed">{formatReconnectNotice(reconnectHint)}</div>
            </div>
          )}

          <div>
            <label
              htmlFor="misskey-server-url"
              className="flex items-center gap-1.5 text-sm font-semibold mb-1.5"
              style={{ color: 'var(--mk-fg)' }}
            >
              <Server className="w-4 h-4" style={{ color: 'var(--mk-accent)' }} />
              Instance URL
            </label>
            <input
              id="misskey-server-url"
              type="url"
              required
              autoFocus
              value={serverUrl}
              onChange={(e) => {
                setServerUrl(e.target.value);
                setVerified(null);
              }}
              placeholder="https://misskey.io or http://192.168.1.20:3000"
              className="mk-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              disabled={busy}
            />
            <p className="text-xs mt-1.5 m-0" style={{ color: 'var(--mk-fg-muted)' }}>
              Supports remote <code className="font-mono">https://</code> or self-hosted LAN{' '}
              <code className="font-mono">http://</code> instances.
            </p>
          </div>

          <div>
            <label
              htmlFor="misskey-api-token"
              className="flex items-center gap-1.5 text-sm font-semibold mb-1.5"
              style={{ color: 'var(--mk-fg)' }}
            >
              <KeyRound className="w-4 h-4" style={{ color: 'var(--mk-accent)' }} />
              API Access Token
            </label>
            <div className="relative">
              <input
                id="misskey-api-token"
                type={showToken ? 'text' : 'password'}
                required
                value={apiToken}
                onChange={(e) => {
                  setApiToken(e.target.value);
                  setVerified(null);
                }}
                placeholder="Paste your Misskey API Bearer token"
                className="mk-input w-full rounded-xl pl-3.5 pr-10 py-2.5 text-sm font-mono"
                autoComplete="off"
                spellCheck={false}
                disabled={busy}
              />
              <button
                type="button"
                onClick={() => setShowToken((prev) => !prev)}
                aria-label={showToken ? 'Hide API token' : 'Show API token'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md cursor-pointer border-0 bg-transparent"
                style={{ color: 'var(--mk-fg-muted)' }}
              >
                {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <p className="text-xs mt-1.5 m-0" style={{ color: 'var(--mk-fg-muted)' }}>
              Create one in your instance web UI under{' '}
              <strong>Settings → API → Generate access token</strong> (account, notes, reactions,
              notifications).
            </p>
          </div>

          {verified && (
            <div
              className="flex items-start gap-2.5 p-3 rounded-xl text-sm"
              style={{
                backgroundColor: 'var(--mk-mint-soft)',
                color: 'var(--mk-mint)',
                border: '1px solid color-mix(in srgb, var(--mk-mint) 35%, transparent)',
              }}
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="font-semibold">
                  {verified.instanceName || verified.serverOrigin}
                  {verified.serverVersion ? ` · v${verified.serverVersion}` : ''}
                </div>
                <div className="text-xs opacity-90 truncate">
                  Verified as <strong>@{verified.username}</strong>
                  {verified.userDisplayName ? ` (${verified.userDisplayName})` : ''} · max note:{' '}
                  {verified.maxNoteTextLength} chars
                </div>
              </div>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3 rounded-xl text-sm"
              style={{
                backgroundColor: 'var(--mk-love-soft)',
                color: 'var(--mk-love)',
                border: '1px solid color-mix(in srgb, var(--mk-love) 35%, transparent)',
              }}
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="break-words">{error}</div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={handleTest}
              disabled={busy || !serverUrl.trim() || !apiToken.trim()}
              className="mk-btn-subtle inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold cursor-pointer"
            >
              {testing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <PlugZap className="w-4 h-4" />
              )}
              Test Connection
            </button>

            <button
              type="submit"
              disabled={busy || !serverUrl.trim() || !apiToken.trim()}
              className="mk-btn-accent flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm cursor-pointer border-0"
            >
              {connecting && <Loader2 className="w-4 h-4 animate-spin" />}
              {connecting ? 'Connecting…' : 'Connect Instance'}
            </button>

            {onCancelSwitch && (
              <button
                type="button"
                onClick={onCancelSwitch}
                disabled={busy}
                className="mk-btn-subtle px-3.5 py-2.5 rounded-xl text-sm cursor-pointer"
              >
                Cancel
              </button>
            )}
          </div>
        </form>

        <div
          className="mt-6 pt-4 flex items-start gap-2.5 text-xs"
          style={{
            borderTop: '1px solid var(--mk-divider)',
            color: 'var(--mk-fg-muted)',
          }}
        >
          <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--mk-accent)' }} />
          <p className="m-0 leading-relaxed">
            Your Bearer token is encrypted via OS keychain (Electron safeStorage) when available
            and never saved in plaintext; if OS encryption is unavailable, it stays in session-only
            memory. Auth is attached exclusively by the scoped main-process proxy bound to this
            configured origin and session.
          </p>
        </div>
      </div>
    </div>
  );
};
