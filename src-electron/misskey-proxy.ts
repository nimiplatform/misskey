import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const MISSKEY_PROXY_PREFIX = '/_misskey_proxy';
export const INTERNAL_MISSKEY_COMPANION_ORIGIN = 'https://misskey.invalid';
export const MISSKEY_CONNECTION_ID_HEADER = 'x-misskey-connection-id';
export const DEFAULT_MAX_NOTE_TEXT_LENGTH = 3000;

export type MisskeyNoteVisibility = 'public' | 'home' | 'followers' | 'specified';

const VALID_VISIBILITIES = new Set<MisskeyNoteVisibility>([
  'public',
  'home',
  'followers',
  'specified',
]);

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

const fileOperationQueues = new Map<string, Promise<void>>();
let atomicWriteCounter = 0;

function canonicalFileOpKey(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function serializeFileOp<T>(filePath: string, task: () => Promise<T>): Promise<T> {
  const key = canonicalFileOpKey(filePath);
  const previous = fileOperationQueues.get(key) ?? Promise.resolve();
  const result = previous.then(task, task);
  const cleanup = result.then(
    () => undefined,
    () => undefined,
  );
  fileOperationQueues.set(key, cleanup);
  void cleanup.then(() => {
    if (fileOperationQueues.get(key) === cleanup) {
      fileOperationQueues.delete(key);
    }
  });
  return result;
}

function isRetryableWindowsRenameError(error: unknown): boolean {
  if (process.platform !== 'win32' || !error || typeof error !== 'object') {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  return code === 'EPERM' || code === 'EACCES' || code === 'EBUSY';
}

async function renameWithWindowsRetry(tempPath: string, filePath: string): Promise<void> {
  const maxAttempts = process.platform === 'win32' ? 4 : 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await rename(tempPath, filePath);
      return;
    } catch (error) {
      if (attempt < maxAttempts && isRetryableWindowsRenameError(error)) {
        await new Promise((resolve) => setTimeout(resolve, attempt * 15));
        continue;
      }
      throw error;
    }
  }
}

export async function atomicWriteFile0600(filePath: string, content: string): Promise<void> {
  await serializeFileOp(filePath, async () => {
    const dir = path.dirname(filePath);
    await mkdir(dir, { mode: 0o700, recursive: true });
    atomicWriteCounter = (atomicWriteCounter + 1) % Number.MAX_SAFE_INTEGER;
    const nonce = `${process.pid}-${Date.now()}-${atomicWriteCounter}-${randomUUID()}`;
    const tempPath = `${filePath}.tmp-${nonce}`;
    try {
      await writeFile(tempPath, content, { encoding: 'utf8', mode: 0o600 });
      await renameWithWindowsRetry(tempPath, filePath);
    } catch (error) {
      await rm(tempPath, { force: true }).catch(() => undefined);
      throw error;
    }
  });
}

async function readFileSerialized(filePath: string): Promise<string> {
  return serializeFileOp(filePath, () => readFile(filePath, 'utf8'));
}

async function removeFileSerialized(filePath: string): Promise<void> {
  await serializeFileOp(filePath, async () => {
    await rm(filePath, { force: true });
  });
}

const BLOCKED_METADATA_HOSTS = new Set([
  '0.0.0.0',
  '100.100.100.200',
  '169.254.169.254',
  '169.254.170.2',
  '::',
  '[::]',
  '[::ffff:169.254.169.254]',
  '[::ffff:a9fe:a9fe]',
  '[::ffff:a9fe:aa02]',
  '[fd00:ec2::254]',
  'fd00:ec2::254',
  'instance-data',
  'metadata',
  'metadata.google.internal',
  'misskey.invalid',
]);

const ALLOWED_METHODS = new Set(['DELETE', 'GET', 'HEAD', 'PATCH', 'POST', 'PUT']);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECT_HOPS = 3;

export const CREDENTIAL_REQUEST_HEADERS = [
  'authorization',
  'cookie',
  'x-api-key',
  'proxy-authorization',
] as const;

export const CREDENTIAL_QUERY_KEYS = new Set([
  'access_token',
  'api_key',
  'apikey',
  'auth',
  'authorization',
  'i',
  'key',
  'password',
  'secret',
  'session',
  'session_token',
  'token',
  'x-api-key',
  'x_api_key',
]);

const FORWARDED_REQUEST_HEADERS = [
  'accept',
  'accept-language',
  'cache-control',
  'content-type',
  'if-modified-since',
  'if-none-match',
  'if-range',
  'range',
] as const;

const STRIPPED_RESPONSE_HEADERS = new Set([
  'clear-site-data',
  'connection',
  'content-security-policy',
  'content-security-policy-report-only',
  'keep-alive',
  'location',
  'proxy-authenticate',
  'proxy-authorization',
  'set-cookie',
  'set-cookie2',
  'strict-transport-security',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'x-frame-options',
]);

export type MisskeyReconnectReason =
  | 'legacy-plaintext-purged'
  | 'encryption-unavailable'
  | 'session-only-reconnect';

export interface MisskeyReconnectHint {
  readonly serverUrl: string;
  readonly instanceName: string | null;
  readonly username: string | null;
  readonly reason: MisskeyReconnectReason;
}

export interface MisskeySecretCipher {
  readonly isAvailable: () => boolean;
  readonly encrypt: (plaintext: string) => string;
  readonly decrypt: (ciphertext: string) => string;
}

export interface MisskeyConnectionProfile {
  readonly serverUrl: string;
  readonly serverOrigin: string;
  readonly apiToken: string;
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
}

export interface MisskeyPublicConnectionProfile {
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
}

export interface VerifiedMisskeyConnection {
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

export interface MisskeyStagedDraft {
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

export interface MisskeyProxyHandlerOptions {
  readonly allowlist: MisskeyServerOriginAllowlist;
  readonly fetchImpl?: typeof fetch;
  readonly getApiTokenForOrigin?: (
    origin: string,
    connectionId?: string,
  ) => string | null | undefined;
  readonly getActiveConnectionId?: () => string | null;
  readonly getActiveServerBasePath?: (origin: string) => string | null;
  readonly rendererOrigin: string;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}

export interface ParsedMisskeyProxyTarget {
  readonly targetOrigin: string;
  readonly targetUrl: URL;
  readonly canonicalPathSegments: readonly string[];
  readonly canonicalPathname: string;
}

export class MisskeyProxyValidationError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'MisskeyProxyValidationError';
    this.statusCode = statusCode;
  }
}

export class MisskeyConnectionSupersededError extends Error {
  readonly statusCode = 409;

  constructor(
    message = 'Misskey connection request was superseded by a newer connect or disconnect.',
  ) {
    super(message);
    this.name = 'MisskeyConnectionSupersededError';
  }
}

export function normalizeMaxNoteTextLength(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const rounded = Math.trunc(value);
    if (rounded >= 100 && rounded <= 50_000) {
      return rounded;
    }
  }
  return DEFAULT_MAX_NOTE_TEXT_LENGTH;
}

export function validateMisskeyApiToken(rawToken: string): string {
  if (typeof rawToken !== 'string') {
    throw new MisskeyProxyValidationError('Misskey API token must be a string.');
  }
  const trimmed = rawToken.trim();
  if (!trimmed || trimmed.length > 2048 || hasControlChars(trimmed)) {
    throw new MisskeyProxyValidationError(
      'Misskey API token is empty or contains invalid characters.',
    );
  }
  return trimmed;
}

export function parseCanonicalPathSegments(rawPathname: string): readonly string[] {
  if (typeof rawPathname !== 'string' || hasControlChars(rawPathname)) {
    throw new MisskeyProxyValidationError('Proxy target path contains control characters.', 400);
  }
  if (rawPathname.includes('\\')) {
    throw new MisskeyProxyValidationError('Proxy target path contains forbidden characters.', 400);
  }

  const trimmedStart = rawPathname.startsWith('/') ? rawPathname.slice(1) : rawPathname;
  if (trimmedStart === '') {
    return [];
  }

  const rawSegments = trimmedStart.split('/');
  const canonical: string[] = [];

  for (let i = 0; i < rawSegments.length; i += 1) {
    const rawSegment = rawSegments[i] ?? '';
    if (rawSegment === '') {
      if (i === rawSegments.length - 1) {
        continue;
      }
      throw new MisskeyProxyValidationError('Proxy target path contains empty segments.', 400);
    }

    if (/%2f|%5c/iu.test(rawSegment)) {
      throw new MisskeyProxyValidationError(
        'Proxy target path segment contains encoded path separators.',
        400,
      );
    }

    let decoded: string;
    try {
      decoded = decodeURIComponent(rawSegment);
    } catch {
      throw new MisskeyProxyValidationError(
        'Proxy target path segment has invalid percent-encoding.',
        400,
      );
    }

    if (decoded.includes('\0') || hasControlChars(decoded)) {
      throw new MisskeyProxyValidationError(
        'Proxy target path segment contains control characters.',
        400,
      );
    }

    if (decoded.includes('/') || decoded.includes('\\')) {
      throw new MisskeyProxyValidationError(
        'Proxy target path segment contains forbidden path separators.',
        400,
      );
    }

    if (decoded === '.' || decoded === '..') {
      throw new MisskeyProxyValidationError(
        'Proxy target path must not contain dot traversal segments.',
        400,
      );
    }

    canonical.push(decoded);
  }

  return canonical;
}

function buildCanonicalPathname(segments: readonly string[]): string {
  if (segments.length === 0) {
    return '/';
  }
  return `/${segments.map((segment) => encodeURIComponent(segment)).join('/')}`;
}

export function validateMisskeyServerOrigin(rawUrl: string): string {
  if (typeof rawUrl !== 'string') {
    throw new MisskeyProxyValidationError('Misskey instance URL must be a string.');
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048 || hasControlChars(trimmed)) {
    throw new MisskeyProxyValidationError(
      'Misskey instance URL is empty or contains invalid characters.',
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new MisskeyProxyValidationError(
      'Misskey instance URL must be a valid absolute HTTP(S) URL.',
    );
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new MisskeyProxyValidationError(
      'Only http:// and https:// Misskey instance URLs are allowed.',
    );
  }

  if (parsed.username || parsed.password) {
    throw new MisskeyProxyValidationError('Misskey instance URL must not embed credentials.');
  }

  if (isBlockedHostname(parsed.hostname)) {
    throw new MisskeyProxyValidationError(
      `Misskey server host "${parsed.hostname}" is blocked by security policy.`,
      403,
    );
  }

  if (isMisskeyProxyPathname(parsed.pathname)) {
    throw new MisskeyProxyValidationError(
      'Misskey instance URL cannot target the local proxy path.',
    );
  }

  return parsed.origin;
}

export function normalizeMisskeyServerUrl(rawUrl: string): string {
  const origin = validateMisskeyServerOrigin(rawUrl);
  const parsed = new URL(rawUrl.trim());
  if (parsed.search || parsed.hash) {
    throw new MisskeyProxyValidationError(
      'Misskey instance URL must not contain query parameters or hash fragments.',
    );
  }
  const canonicalSegments = parseCanonicalPathSegments(parsed.pathname);
  const trimmedSegments =
    canonicalSegments.length >= 1 &&
    canonicalSegments[canonicalSegments.length - 1]?.toLowerCase() === 'api'
      ? canonicalSegments.slice(0, -1)
      : canonicalSegments;
  const subpath = trimmedSegments.length > 0 ? buildCanonicalPathname(trimmedSegments) : '';
  return `${origin}${subpath}`;
}

export function toPublicConnectionProfile(
  profile: MisskeyConnectionProfile,
): MisskeyPublicConnectionProfile {
  return {
    serverUrl: profile.serverUrl,
    serverOrigin: profile.serverOrigin,
    instanceName: profile.instanceName,
    serverVersion: profile.serverVersion,
    maxNoteTextLength: profile.maxNoteTextLength,
    userId: profile.userId,
    username: profile.username,
    userDisplayName: profile.userDisplayName,
    avatarUrl: profile.avatarUrl,
    connectedAt: profile.connectedAt,
    connectionId: profile.connectionId,
    sessionOnly: profile.sessionOnly,
  };
}

export class MisskeyServerOriginAllowlist {
  private readonly origins = new Set<string>();
  private readonly storageFilePath: null | string;
  private opQueue: Promise<unknown> = Promise.resolve();

  constructor(storageFilePath: null | string = null, initialUrls: readonly string[] = []) {
    this.storageFilePath = storageFilePath;
    for (const rawUrl of initialUrls) {
      try {
        this.origins.add(validateMisskeyServerOrigin(rawUrl));
      } catch {
        // Ignore invalid initial entries.
      }
    }
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.opQueue.then(task, task);
    this.opQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async allowOrigin(rawUrl: string): Promise<string> {
    return this.enqueue(async () => {
      const canonical = validateMisskeyServerOrigin(rawUrl);
      if (!this.origins.has(canonical)) {
        this.origins.add(canonical);
        await this.persist();
      }
      return canonical;
    });
  }

  isAllowed(origin: string): boolean {
    try {
      const canonical = validateMisskeyServerOrigin(origin);
      return this.origins.has(canonical);
    } catch {
      return false;
    }
  }

  list(): readonly string[] {
    return [...this.origins].sort();
  }

  async load(): Promise<void> {
    return this.enqueue(async () => {
      if (!this.storageFilePath) {
        return;
      }
      try {
        const raw = await readFileSerialized(this.storageFilePath);
        const parsed = JSON.parse(raw) as { origins?: unknown };
        if (!Array.isArray(parsed?.origins)) {
          this.origins.clear();
          return;
        }
        this.origins.clear();
        for (const item of parsed.origins) {
          if (typeof item !== 'string') {
            continue;
          }
          try {
            this.origins.add(validateMisskeyServerOrigin(item));
          } catch {
            // Skip invalid or retired origins.
          }
        }
      } catch {
        this.origins.clear();
      }
    });
  }

  async syncOrigins(rawUrls: readonly string[]): Promise<readonly string[]> {
    return this.enqueue(async () => {
      const next = new Set<string>();
      for (const item of rawUrls) {
        if (typeof item !== 'string' || !item.trim()) {
          continue;
        }
        try {
          next.add(validateMisskeyServerOrigin(item));
        } catch {
          // Ignore invalid URL drafts.
        }
      }
      this.origins.clear();
      for (const origin of next) {
        this.origins.add(origin);
      }
      await this.persist();
      return this.list();
    });
  }

  async clear(): Promise<void> {
    return this.enqueue(async () => {
      this.origins.clear();
      await this.persist();
    });
  }

  private async persist(): Promise<void> {
    if (!this.storageFilePath) {
      return;
    }
    await atomicWriteFile0600(
      this.storageFilePath,
      `${JSON.stringify({ origins: this.list() }, null, 2)}\n`,
    );
  }
}

interface StoredConnectionFilePayload {
  readonly serverUrl?: unknown;
  readonly apiToken?: unknown;
  readonly token?: unknown;
  readonly i?: unknown;
  readonly apiTokenEncrypted?: unknown;
  readonly instanceName?: unknown;
  readonly serverVersion?: unknown;
  readonly maxNoteTextLength?: unknown;
  readonly userId?: unknown;
  readonly username?: unknown;
  readonly userDisplayName?: unknown;
  readonly avatarUrl?: unknown;
  readonly connectedAt?: unknown;
}

export class MisskeyConnectionStore {
  private profile: MisskeyConnectionProfile | null = null;
  private reconnectHint: MisskeyReconnectHint | null = null;
  private opQueue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly storageFilePath: string | null,
    private readonly allowlist: MisskeyServerOriginAllowlist,
    private readonly cipher?: MisskeySecretCipher,
  ) {}

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.opQueue.then(task, task);
    this.opQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  get(): MisskeyConnectionProfile | null {
    return this.profile;
  }

  getPublicProfile(): MisskeyPublicConnectionProfile | null {
    return this.profile ? toPublicConnectionProfile(this.profile) : null;
  }

  getReconnectHint(): MisskeyReconnectHint | null {
    return this.reconnectHint;
  }

  getActiveConnectionId(): string | null {
    return this.profile?.connectionId ?? null;
  }

  getBasePathnameForOrigin(origin: string): string | null {
    if (!this.profile) {
      return null;
    }
    try {
      const canonical = validateMisskeyServerOrigin(origin);
      if (canonical !== this.profile.serverOrigin) {
        return null;
      }
      return new URL(this.profile.serverUrl).pathname;
    } catch {
      return null;
    }
  }

  getApiTokenForOrigin(origin: string, connectionId?: string): string | null {
    if (!this.profile || !this.profile.apiToken) {
      return null;
    }
    if (connectionId !== undefined && connectionId !== this.profile.connectionId) {
      return null;
    }
    try {
      const canonical = validateMisskeyServerOrigin(origin);
      return canonical === this.profile.serverOrigin ? this.profile.apiToken : null;
    } catch {
      return null;
    }
  }

  private async writeDiskPayload(payload: Record<string, unknown>): Promise<void> {
    if (!this.storageFilePath) {
      return;
    }
    await atomicWriteFile0600(this.storageFilePath, `${JSON.stringify(payload, null, 2)}\n`);
  }

  async load(): Promise<MisskeyConnectionProfile | null> {
    return this.enqueue(async () => {
      if (!this.storageFilePath) {
        await this.allowlist.syncOrigins(this.profile ? [this.profile.serverOrigin] : []);
        return this.profile;
      }

      let raw: string;
      try {
        raw = await readFileSerialized(this.storageFilePath);
      } catch {
        this.profile = null;
        this.reconnectHint = null;
        await this.allowlist.syncOrigins([]);
        return null;
      }

      try {
        const parsed = JSON.parse(raw) as StoredConnectionFilePayload;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new MisskeyProxyValidationError('Stored Misskey connection profile must be an object.');
        }

        const serverUrl = normalizeMisskeyServerUrl(
          typeof parsed.serverUrl === 'string' ? parsed.serverUrl : '',
        );
        const serverOrigin = new URL(serverUrl).origin;
        const instanceName =
          typeof parsed.instanceName === 'string' && parsed.instanceName.trim()
            ? parsed.instanceName.trim()
            : null;
        const serverVersion =
          typeof parsed.serverVersion === 'string' && parsed.serverVersion.trim()
            ? parsed.serverVersion.trim()
            : null;
        const maxNoteTextLength = normalizeMaxNoteTextLength(parsed.maxNoteTextLength);
        const userId =
          typeof parsed.userId === 'string' && parsed.userId.trim() ? parsed.userId.trim() : null;
        const username =
          typeof parsed.username === 'string' && parsed.username.trim()
            ? parsed.username.trim()
            : null;
        const userDisplayName =
          typeof parsed.userDisplayName === 'string' && parsed.userDisplayName.trim()
            ? parsed.userDisplayName.trim()
            : null;
        const avatarUrl =
          typeof parsed.avatarUrl === 'string' && parsed.avatarUrl.trim()
            ? parsed.avatarUrl.trim()
            : null;
        const connectedAt =
          typeof parsed.connectedAt === 'string' && parsed.connectedAt.trim()
            ? parsed.connectedAt.trim()
            : new Date().toISOString();

        const hasPlaintextField = 'apiToken' in parsed || 'token' in parsed || 'i' in parsed;
        const hasLegacyPlaintext =
          (typeof parsed.apiToken === 'string' && parsed.apiToken.trim().length > 0) ||
          (typeof parsed.token === 'string' && parsed.token.trim().length > 0) ||
          (typeof parsed.i === 'string' && parsed.i.trim().length > 0);
        const hasEncryptedField =
          typeof parsed.apiTokenEncrypted === 'string' &&
          parsed.apiTokenEncrypted.trim().length > 0;

        let decryptedToken: string | null = null;
        if (hasEncryptedField && this.cipher?.isAvailable()) {
          try {
            decryptedToken = validateMisskeyApiToken(
              this.cipher.decrypt((parsed.apiTokenEncrypted as string).trim()),
            );
          } catch {
            decryptedToken = null;
          }
        }

        if (decryptedToken) {
          if (hasPlaintextField || hasLegacyPlaintext) {
            await this.writeDiskPayload({
              serverUrl,
              apiTokenEncrypted: (parsed.apiTokenEncrypted as string).trim(),
              instanceName,
              serverVersion,
              maxNoteTextLength,
              userId,
              username,
              userDisplayName,
              avatarUrl,
              connectedAt,
            });
          }

          this.profile = {
            serverUrl,
            serverOrigin,
            apiToken: decryptedToken,
            instanceName,
            serverVersion,
            maxNoteTextLength,
            userId,
            username,
            userDisplayName,
            avatarUrl,
            connectedAt,
            connectionId: randomUUID(),
            sessionOnly: false,
          };
          this.reconnectHint = null;
          await this.allowlist.syncOrigins([serverOrigin]);
          return this.profile;
        }

        // Fail closed: NEVER accept plaintext tokens from disk. Purge legacy plaintext immediately.
        this.profile = null;
        if (hasPlaintextField || hasLegacyPlaintext) {
          await this.writeDiskPayload({
            serverUrl,
            ...(hasEncryptedField
              ? { apiTokenEncrypted: (parsed.apiTokenEncrypted as string).trim() }
              : {}),
            instanceName,
            serverVersion,
            maxNoteTextLength,
            userId,
            username,
            userDisplayName,
            avatarUrl,
            connectedAt,
          });
          this.reconnectHint = {
            serverUrl,
            instanceName,
            username,
            reason: 'legacy-plaintext-purged',
          };
        } else if (hasEncryptedField) {
          this.reconnectHint = {
            serverUrl,
            instanceName,
            username,
            reason: 'encryption-unavailable',
          };
        } else {
          this.reconnectHint = {
            serverUrl,
            instanceName,
            username,
            reason: 'session-only-reconnect',
          };
        }

        await this.allowlist.syncOrigins([]);
        return null;
      } catch {
        if (
          raw.includes('apiToken') ||
          raw.includes('"token"') ||
          raw.includes('"i"')
        ) {
          await removeFileSerialized(this.storageFilePath).catch(() => undefined);
        }
        this.profile = null;
        this.reconnectHint = null;
        await this.allowlist.syncOrigins([]);
        return null;
      }
    });
  }

  async save(
    input: {
      readonly serverUrl: string;
      readonly apiToken: string;
      readonly instanceName?: string | null;
      readonly serverVersion?: string | null;
      readonly maxNoteTextLength?: number;
      readonly userId?: string | null;
      readonly username?: string | null;
      readonly userDisplayName?: string | null;
      readonly avatarUrl?: string | null;
      readonly connectedAt?: string;
    },
    options?: {
      readonly shouldCommit?: () => boolean;
    },
  ): Promise<MisskeyConnectionProfile> {
    return this.enqueue(async () => {
      if (options?.shouldCommit && !options.shouldCommit()) {
        throw new MisskeyConnectionSupersededError();
      }

      const serverUrl = normalizeMisskeyServerUrl(input.serverUrl);
      const serverOrigin = new URL(serverUrl).origin;
      const apiToken = validateMisskeyApiToken(input.apiToken);

      let encryptedToken: string | null = null;
      if (this.cipher?.isAvailable()) {
        try {
          const candidate = this.cipher.encrypt(apiToken);
          if (typeof candidate === 'string' && candidate.trim()) {
            encryptedToken = candidate.trim();
          }
        } catch {
          encryptedToken = null;
        }
      }
      const sessionOnly = encryptedToken === null;

      const next: MisskeyConnectionProfile = {
        serverUrl,
        serverOrigin,
        apiToken,
        instanceName:
          typeof input.instanceName === 'string' && input.instanceName.trim()
            ? input.instanceName.trim()
            : null,
        serverVersion:
          typeof input.serverVersion === 'string' && input.serverVersion.trim()
            ? input.serverVersion.trim()
            : null,
        maxNoteTextLength: normalizeMaxNoteTextLength(input.maxNoteTextLength),
        userId:
          typeof input.userId === 'string' && input.userId.trim() ? input.userId.trim() : null,
        username:
          typeof input.username === 'string' && input.username.trim()
            ? input.username.trim()
            : null,
        userDisplayName:
          typeof input.userDisplayName === 'string' && input.userDisplayName.trim()
            ? input.userDisplayName.trim()
            : null,
        avatarUrl:
          typeof input.avatarUrl === 'string' && input.avatarUrl.trim()
            ? input.avatarUrl.trim()
            : null,
        connectedAt: input.connectedAt ?? new Date().toISOString(),
        connectionId: randomUUID(),
        sessionOnly,
      };

      if (this.storageFilePath) {
        // NEVER write plaintext apiToken to disk. When safeStorage encryption is
        // unavailable, persist only non-sensitive metadata (overwriting any legacy
        // plaintext token) and retain the API token strictly in session-only memory.
        await this.writeDiskPayload({
          serverUrl: next.serverUrl,
          ...(encryptedToken ? { apiTokenEncrypted: encryptedToken } : {}),
          instanceName: next.instanceName,
          serverVersion: next.serverVersion,
          maxNoteTextLength: next.maxNoteTextLength,
          userId: next.userId,
          username: next.username,
          userDisplayName: next.userDisplayName,
          avatarUrl: next.avatarUrl,
          connectedAt: next.connectedAt,
        });
      }

      if (options?.shouldCommit && !options.shouldCommit()) {
        throw new MisskeyConnectionSupersededError();
      }

      this.profile = next;
      this.reconnectHint = null;
      await this.allowlist.syncOrigins([serverOrigin]);
      return next;
    });
  }

  async clear(): Promise<void> {
    return this.enqueue(async () => {
      this.profile = null;
      this.reconnectHint = null;
      await this.allowlist.clear();
      if (this.storageFilePath) {
        await removeFileSerialized(this.storageFilePath);
      }
    });
  }
}

const MAX_STAGED_DRAFTS = 100;

export class MisskeyDraftStore {
  private drafts: MisskeyStagedDraft[] = [];
  private opQueue: Promise<unknown> = Promise.resolve();

  constructor(private readonly storageFilePath: string | null) {}

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.opQueue.then(task, task);
    this.opQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  list(serverOrigin?: string, userId?: string | null): readonly MisskeyStagedDraft[] {
    return this.drafts.filter((draft) => {
      if (serverOrigin !== undefined && draft.serverOrigin !== serverOrigin) {
        return false;
      }
      if (userId !== undefined && draft.userId !== userId) {
        return false;
      }
      return true;
    });
  }

  async load(): Promise<readonly MisskeyStagedDraft[]> {
    return this.enqueue(async () => {
      if (!this.storageFilePath) {
        return this.list();
      }
      try {
        const raw = await readFileSerialized(this.storageFilePath);
        const parsed = JSON.parse(raw) as { drafts?: unknown };
        if (!Array.isArray(parsed?.drafts)) {
          this.drafts = [];
          return this.list();
        }
        const next: MisskeyStagedDraft[] = [];
        for (const item of parsed.drafts) {
          const sanitized = sanitizeStoredDraft(item);
          if (sanitized) {
            next.push(sanitized);
          }
        }
        this.drafts = next.slice(0, MAX_STAGED_DRAFTS);
      } catch {
        this.drafts = [];
      }
      return this.list();
    });
  }

  async add(input: {
    readonly serverOrigin: string;
    readonly userId?: string | null;
    readonly text: string;
    readonly cw?: string | null;
    readonly visibility?: MisskeyNoteVisibility;
    readonly localOnly?: boolean;
    readonly replyId?: string | null;
    readonly source: 'user' | 'integration';
  }): Promise<MisskeyStagedDraft> {
    return this.enqueue(async () => {
      const serverOrigin = validateMisskeyServerOrigin(input.serverOrigin);
      const text = input.text.trim();
      if (!text) {
        throw new MisskeyProxyValidationError('Draft text cannot be empty.');
      }
      const userId =
        typeof input.userId === 'string' && input.userId.trim()
          ? input.userId.trim().slice(0, 128)
          : null;
      const cw =
        typeof input.cw === 'string' && input.cw.trim() ? input.cw.trim().slice(0, 512) : null;
      const visibility: MisskeyNoteVisibility =
        input.visibility && VALID_VISIBILITIES.has(input.visibility) ? input.visibility : 'public';
      const replyId =
        typeof input.replyId === 'string' && input.replyId.trim()
          ? input.replyId.trim().slice(0, 128)
          : null;

      const draft: MisskeyStagedDraft = {
        id: `draft_${randomUUID()}`,
        serverOrigin,
        userId,
        text,
        cw,
        visibility,
        localOnly: Boolean(input.localOnly),
        replyId,
        createdAt: new Date().toISOString(),
        source: input.source,
      };

      this.drafts = [draft, ...this.drafts].slice(0, MAX_STAGED_DRAFTS);
      await this.persist();
      return draft;
    });
  }

  async remove(
    draftId: string,
    scope?: { readonly serverOrigin: string; readonly userId?: string | null },
  ): Promise<boolean> {
    return this.enqueue(async () => {
      const before = this.drafts.length;
      this.drafts = this.drafts.filter((item) => {
        if (item.id !== draftId) {
          return true;
        }
        if (scope) {
          if (item.serverOrigin !== scope.serverOrigin) {
            return true;
          }
          if (scope.userId !== undefined && item.userId !== scope.userId) {
            return true;
          }
        }
        return false;
      });
      if (this.drafts.length === before) {
        return false;
      }
      await this.persist();
      return true;
    });
  }

  async clear(): Promise<void> {
    return this.enqueue(async () => {
      this.drafts = [];
      if (this.storageFilePath) {
        await removeFileSerialized(this.storageFilePath);
      }
    });
  }

  private async persist(): Promise<void> {
    if (!this.storageFilePath) {
      return;
    }
    await atomicWriteFile0600(
      this.storageFilePath,
      `${JSON.stringify({ drafts: this.drafts }, null, 2)}\n`,
    );
  }
}

function sanitizeStoredDraft(raw: unknown): MisskeyStagedDraft | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.id !== 'string' ||
    !obj.id.trim() ||
    typeof obj.serverOrigin !== 'string' ||
    typeof obj.text !== 'string' ||
    !obj.text.trim()
  ) {
    return null;
  }
  let serverOrigin: string;
  try {
    serverOrigin = validateMisskeyServerOrigin(obj.serverOrigin);
  } catch {
    return null;
  }
  const visibility =
    typeof obj.visibility === 'string' &&
    VALID_VISIBILITIES.has(obj.visibility as MisskeyNoteVisibility)
      ? (obj.visibility as MisskeyNoteVisibility)
      : 'public';
  return {
    id: obj.id.trim(),
    serverOrigin,
    userId:
      typeof obj.userId === 'string' && obj.userId.trim() ? obj.userId.trim().slice(0, 128) : null,
    text: obj.text,
    cw: typeof obj.cw === 'string' && obj.cw.trim() ? obj.cw.trim().slice(0, 512) : null,
    visibility,
    localOnly: Boolean(obj.localOnly),
    replyId: typeof obj.replyId === 'string' && obj.replyId.trim() ? obj.replyId.trim() : null,
    createdAt:
      typeof obj.createdAt === 'string' && obj.createdAt.trim()
        ? obj.createdAt.trim()
        : new Date().toISOString(),
    source: obj.source === 'integration' ? 'integration' : 'user',
  };
}

export function encodeMisskeyProxyBaseUrl(rawServerUrl: string, proxyOrigin: string): string {
  const trimmed = rawServerUrl.trim();
  const normalizedProxyOrigin = new URL(proxyOrigin).origin;
  const existingPrefix = `${normalizedProxyOrigin}${MISSKEY_PROXY_PREFIX}/`;
  if (trimmed.startsWith(existingPrefix)) {
    return trimmed.replace(/\/+$/u, '');
  }

  const normalizedServerUrl = normalizeMisskeyServerUrl(trimmed);
  const parsed = new URL(normalizedServerUrl);
  const scheme = parsed.protocol === 'https:' ? 'https' : 'http';
  const hostSegment = parsed.hostname.includes(':')
    ? encodeURIComponent(parsed.host)
    : parsed.host;
  const cleanSubpath = parsed.pathname.replace(/\/+$/u, '');
  const subpath = cleanSubpath === '/' ? '' : cleanSubpath;

  return `${normalizedProxyOrigin}${MISSKEY_PROXY_PREFIX}/${scheme}/${hostSegment}${subpath}`;
}

export function isMisskeyProxyPathname(pathname: string): boolean {
  return pathname === MISSKEY_PROXY_PREFIX || pathname.startsWith(`${MISSKEY_PROXY_PREFIX}/`);
}

export function parseMisskeyProxyRequestUrl(requestUrl: URL): ParsedMisskeyProxyTarget {
  const rawHref = requestUrl.href;
  if (hasControlChars(rawHref)) {
    throw new MisskeyProxyValidationError('Proxy request URL contains control characters.');
  }

  const prefixWithSlash = `${MISSKEY_PROXY_PREFIX}/`;
  if (!requestUrl.pathname.startsWith(prefixWithSlash)) {
    throw new MisskeyProxyValidationError('Invalid Misskey proxy path prefix.');
  }

  const remainder = requestUrl.pathname.slice(prefixWithSlash.length);
  const segments = remainder.split('/');
  const schemeSegment = segments[0] ?? '';
  const rawHostSegment = segments[1] ?? '';

  if (schemeSegment !== 'http' && schemeSegment !== 'https') {
    throw new MisskeyProxyValidationError('Proxy scheme segment must be http or https.');
  }
  if (!rawHostSegment) {
    throw new MisskeyProxyValidationError('Proxy target host segment is missing.');
  }

  let decodedHost: string;
  try {
    decodedHost = decodeURIComponent(rawHostSegment);
  } catch {
    throw new MisskeyProxyValidationError(
      'Proxy target host segment has invalid percent-encoding.',
    );
  }

  if (!decodedHost || hasControlChars(decodedHost) || /[\\/?#@\s]/u.test(decodedHost)) {
    throw new MisskeyProxyValidationError(
      'Proxy target host segment contains forbidden characters.',
    );
  }

  let candidateBase: URL;
  try {
    candidateBase = new URL(`${schemeSegment}://${decodedHost}`);
  } catch {
    throw new MisskeyProxyValidationError('Proxy target host is not a valid origin.');
  }

  if (
    candidateBase.host.toLowerCase() !== decodedHost.toLowerCase() ||
    candidateBase.pathname !== '/'
  ) {
    throw new MisskeyProxyValidationError(
      'Proxy target host failed canonical host verification.',
    );
  }

  const targetOrigin = validateMisskeyServerOrigin(candidateBase.origin);
  const restSegments = segments.slice(2);
  const rawRestPath = restSegments.length > 0 ? `/${restSegments.join('/')}` : '/';
  const canonicalPathSegments = parseCanonicalPathSegments(rawRestPath);
  const canonicalPathname = buildCanonicalPathname(canonicalPathSegments);

  const targetUrl = new URL(targetOrigin);
  targetUrl.pathname = canonicalPathname;
  targetUrl.search = requestUrl.search;

  if (targetUrl.origin !== targetOrigin) {
    throw new MisskeyProxyValidationError('Resolved target URL escaped target origin.');
  }

  return { targetOrigin, targetUrl, canonicalPathSegments, canonicalPathname };
}

function stripCrossOriginQueryCredentials(sourceUrl: URL, targetUrl: URL): void {
  const sourceCredentialValues = new Set<string>();
  for (const [key, value] of sourceUrl.searchParams.entries()) {
    const lower = key.toLowerCase();
    if (CREDENTIAL_QUERY_KEYS.has(lower) && value.length > 0) {
      sourceCredentialValues.add(value);
    }
  }

  const keysToDelete: string[] = [];
  for (const [key, value] of targetUrl.searchParams.entries()) {
    const lower = key.toLowerCase();
    if (
      CREDENTIAL_QUERY_KEYS.has(lower) ||
      (value.length > 0 && sourceCredentialValues.has(value))
    ) {
      keysToDelete.push(key);
    }
  }
  for (const key of keysToDelete) {
    targetUrl.searchParams.delete(key);
  }
}

function stripRendererInjectedMisskeyToken(
  contentType: string | null,
  body: ArrayBuffer | undefined,
): ArrayBuffer | undefined {
  if (!body || !contentType || !contentType.toLowerCase().includes('application/json')) {
    return body;
  }
  try {
    const text = new TextDecoder().decode(body);
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'i' in parsed) {
      const sanitized = { ...(parsed as Record<string, unknown>) };
      delete sanitized.i;
      const encoded = new TextEncoder().encode(JSON.stringify(sanitized));
      return encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength);
    }
  } catch {
    // Non-JSON or malformed payload passes through as raw bytes without altering framing.
  }
  return body;
}

export async function handleMisskeyProxyRequest(
  request: Request,
  options: MisskeyProxyHandlerOptions,
): Promise<Response> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const secFetchSite = request.headers.get('sec-fetch-site');
  const requestOrigin = request.headers.get('origin');

  if (
    secFetchSite === 'cross-site' ||
    (requestOrigin !== null && requestOrigin !== options.rendererOrigin)
  ) {
    return Response.json(
      { error: 'Cross-origin access to Misskey companion proxy is forbidden.' },
      { status: 403 },
    );
  }

  const method = request.method.toUpperCase();
  if (method === 'OPTIONS') {
    return new Response(null, { status: 204 });
  }
  if (!ALLOWED_METHODS.has(method)) {
    return Response.json({ error: `Unsupported HTTP method: ${method}` }, { status: 405 });
  }

  let parsedTarget: ParsedMisskeyProxyTarget;
  try {
    parsedTarget = parseMisskeyProxyRequestUrl(new URL(request.url));
  } catch (error) {
    const status = error instanceof MisskeyProxyValidationError ? error.statusCode : 400;
    const message = error instanceof Error ? error.message : 'Invalid Misskey proxy URL.';
    return Response.json({ error: message }, { status });
  }

  if (!options.allowlist.isAllowed(parsedTarget.targetOrigin)) {
    return Response.json(
      { error: 'Target Misskey server origin is not authorized.' },
      { status: 403 },
    );
  }

  let activeConnectionId: string | undefined;
  const expectedConnectionId = request.headers.get(MISSKEY_CONNECTION_ID_HEADER);
  if (options.getActiveConnectionId) {
    const currentId = options.getActiveConnectionId();
    if (!currentId) {
      return Response.json(
        { error: 'No active Misskey instance connection. Connect to an instance first.' },
        { status: 401 },
      );
    }
    if (expectedConnectionId !== null) {
      if (expectedConnectionId !== currentId) {
        return Response.json(
          {
            error:
              'Misskey instance connection changed or was disconnected. Refresh before retrying.',
          },
          { status: 409 },
        );
      }
    } else if (method !== 'GET' && method !== 'HEAD') {
      return Response.json(
        {
          error:
            'Missing Misskey session connection binding header. Refresh before retrying.',
        },
        { status: 409 },
      );
    }
    activeConnectionId = currentId;
  }

  let configuredBaseSegments: readonly string[] | null = null;
  if (options.getActiveServerBasePath) {
    const configuredBasePathname = options.getActiveServerBasePath(parsedTarget.targetOrigin);
    if (configuredBasePathname === null) {
      return Response.json(
        { error: 'Target Misskey server origin does not match the active instance configuration.' },
        { status: 403 },
      );
    }
    configuredBaseSegments = parseCanonicalPathSegments(configuredBasePathname);
    const matchesBasePath =
      parsedTarget.canonicalPathSegments.length >= configuredBaseSegments.length &&
      configuredBaseSegments.every((seg, idx) => parsedTarget.canonicalPathSegments[idx] === seg);
    if (!matchesBasePath) {
      return Response.json(
        { error: 'Target request path is outside the configured Misskey instance base path.' },
        { status: 403 },
      );
    }
  }

  // Forward ONLY non-credential headers from the renderer; auth is strictly main-process owned.
  const forwardedHeaders = new Headers();
  for (const headerName of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(headerName);
    if (value && !hasControlChars(value)) {
      forwardedHeaders.set(headerName, value);
    }
  }

  // Inject configured Misskey Bearer token strictly in main process bound to origin + connectionId.
  if (options.getApiTokenForOrigin) {
    const storedToken = options.getApiTokenForOrigin(
      parsedTarget.targetOrigin,
      activeConnectionId,
    );
    if (!storedToken || hasControlChars(storedToken)) {
      return Response.json(
        {
          error:
            'No active Misskey instance credentials are available for this origin. Connect to your Misskey instance first.',
        },
        { status: 401 },
      );
    }
    forwardedHeaders.set('authorization', `Bearer ${storedToken.trim()}`);
  }

  // Request unencoded upstream bytes so Content-Length and Content-Range remain exact.
  forwardedHeaders.set('accept-encoding', 'identity');

  const signals: AbortSignal[] = [request.signal];
  if (options.signal) {
    signals.push(options.signal);
  }
  if (options.timeoutMs && options.timeoutMs > 0) {
    signals.push(AbortSignal.timeout(options.timeoutMs));
  }
  const combinedSignal = signals.length === 1 ? signals[0] : AbortSignal.any(signals);

  const hasBody = method !== 'GET' && method !== 'HEAD';
  const rawBufferedBody = hasBody && request.body ? await request.arrayBuffer() : undefined;
  const bufferedBody = stripRendererInjectedMisskeyToken(
    forwardedHeaders.get('content-type'),
    rawBufferedBody,
  );

  let currentUrl = parsedTarget.targetUrl;
  let currentMethod = method;
  let currentBody = bufferedBody;
  let upstream: Response | undefined;

  try {
    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
      if (options.getActiveConnectionId) {
        const liveConnectionId = options.getActiveConnectionId();
        if (!liveConnectionId) {
          return Response.json(
            { error: 'No active Misskey instance connection. Connect to an instance first.' },
            { status: 401 },
          );
        }
        if (liveConnectionId !== activeConnectionId) {
          return Response.json(
            {
              error:
                'Misskey instance connection changed or was disconnected. Refresh before retrying.',
            },
            { status: 409 },
          );
        }
      }

      upstream = await fetchImpl(currentUrl, {
        headers: forwardedHeaders,
        method: currentMethod,
        ...(currentBody !== undefined && currentMethod !== 'GET' && currentMethod !== 'HEAD'
          ? { body: currentBody }
          : {}),
        redirect: 'manual',
        signal: combinedSignal,
      });

      if (!REDIRECT_STATUSES.has(upstream.status)) {
        break;
      }

      const locationHeader = upstream.headers.get('location');
      void upstream.body?.cancel().catch(() => undefined);

      if (!locationHeader || hop === MAX_REDIRECT_HOPS) {
        return Response.json(
          { error: 'Upstream Misskey server returned an invalid or excessive redirect.' },
          { status: 502 },
        );
      }

      let nextUrl: URL;
      let canonicalNextSegments: readonly string[];
      try {
        nextUrl = new URL(locationHeader, currentUrl);
        if (nextUrl.username || nextUrl.password) {
          throw new MisskeyProxyValidationError(
            'Upstream redirect target must not embed credentials.',
            403,
          );
        }
        validateMisskeyServerOrigin(nextUrl.href);
        canonicalNextSegments = parseCanonicalPathSegments(nextUrl.pathname);
        nextUrl.pathname = buildCanonicalPathname(canonicalNextSegments);
      } catch (error) {
        const status = error instanceof MisskeyProxyValidationError ? error.statusCode : 403;
        return Response.json(
          { error: 'Upstream redirect target was blocked by security policy.' },
          { status },
        );
      }

      if (!options.allowlist.isAllowed(nextUrl.origin)) {
        return Response.json(
          { error: 'Upstream redirect to an unconfigured server origin is forbidden.' },
          { status: 403 },
        );
      }

      if (
        configuredBaseSegments &&
        nextUrl.origin === parsedTarget.targetOrigin &&
        !(
          canonicalNextSegments.length >= configuredBaseSegments.length &&
          configuredBaseSegments.every((seg, idx) => canonicalNextSegments[idx] === seg)
        )
      ) {
        return Response.json(
          {
            error:
              'Upstream redirect target path is outside the configured Misskey instance base path.',
          },
          { status: 403 },
        );
      }

      if (
        upstream.status === 303 ||
        ((upstream.status === 301 || upstream.status === 302) && currentMethod === 'POST')
      ) {
        currentMethod = 'GET';
        currentBody = undefined;
        forwardedHeaders.delete('content-type');
      }

      if (nextUrl.origin !== currentUrl.origin) {
        const hasBodyOrUnsafeMethod =
          currentBody !== undefined || (currentMethod !== 'GET' && currentMethod !== 'HEAD');
        if (upstream.status === 307 || upstream.status === 308 || hasBodyOrUnsafeMethod) {
          return Response.json(
            {
              error: hasBodyOrUnsafeMethod
                ? 'Upstream cross-origin redirect with request body is forbidden.'
                : `Upstream cross-origin ${upstream.status} redirect is forbidden.`,
            },
            { status: 403 },
          );
        }
        for (const headerName of CREDENTIAL_REQUEST_HEADERS) {
          forwardedHeaders.delete(headerName);
        }
        stripCrossOriginQueryCredentials(currentUrl, nextUrl);
      }

      currentUrl = nextUrl;
    }
  } catch (error) {
    if (combinedSignal?.aborted) {
      return new Response(null, { status: 499 });
    }
    return Response.json(
      {
        error:
          error instanceof Error
            ? `Unable to reach Misskey instance: ${error.message}`
            : 'Unable to reach Misskey instance.',
      },
      { status: 502 },
    );
  }

  if (!upstream) {
    return Response.json({ error: 'No response from Misskey instance.' }, { status: 502 });
  }

  const hadContentEncoding = upstream.headers.has('content-encoding');
  const responseHeaders = new Headers();
  upstream.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (STRIPPED_RESPONSE_HEADERS.has(lower) || lower.startsWith('access-control-')) {
      return;
    }
    if (hadContentEncoding && (lower === 'content-encoding' || lower === 'content-length')) {
      return;
    }
    responseHeaders.set(key, value);
  });

  responseHeaders.set('x-content-type-options', 'nosniff');
  if (!isMediaContentType(responseHeaders.get('content-type'))) {
    responseHeaders.set('content-security-policy', "sandbox; default-src 'none'");
  }

  const statusWithoutBody =
    upstream.status === 204 || upstream.status === 205 || upstream.status === 304;

  return new Response(statusWithoutBody ? null : upstream.body, {
    headers: responseHeaders,
    status: upstream.status,
  });
}

export async function verifyMisskeyServerConnection(options: {
  readonly serverUrl: string;
  readonly apiToken: string;
  readonly fetchImpl?: typeof fetch;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}): Promise<VerifiedMisskeyConnection> {
  const serverUrl = normalizeMisskeyServerUrl(options.serverUrl);
  const serverOrigin = new URL(serverUrl).origin;
  const serverBasePathname = new URL(serverUrl).pathname;
  const apiToken = validateMisskeyApiToken(options.apiToken);

  const allowlist = new MisskeyServerOriginAllowlist(null, [serverOrigin]);
  const proxyBase = encodeMisskeyProxyBaseUrl(serverUrl, INTERNAL_MISSKEY_COMPANION_ORIGIN);
  const proxyOptions: MisskeyProxyHandlerOptions = {
    allowlist,
    fetchImpl: options.fetchImpl,
    getApiTokenForOrigin: (origin) => (origin === serverOrigin ? apiToken : null),
    getActiveServerBasePath: (origin) => (origin === serverOrigin ? serverBasePathname : null),
    rendererOrigin: INTERNAL_MISSKEY_COMPANION_ORIGIN,
    ...(options.signal ? { signal: options.signal } : {}),
    timeoutMs: options.timeoutMs ?? 15_000,
  };

  // 1. Verify Misskey-compatible instance metadata via POST /api/meta
  const metaRes = await handleMisskeyProxyRequest(
    new Request(`${proxyBase}/api/meta`, {
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
      },
      method: 'POST',
      body: JSON.stringify({ detail: false }),
    }),
    proxyOptions,
  );
  if (!metaRes.ok) {
    const detail = await readErrorSummary(metaRes);
    throw new MisskeyProxyValidationError(
      `Misskey /api/meta check failed (HTTP ${metaRes.status})${detail ? `: ${detail}` : ''}. Verify this is a Misskey, Sharkey, or Firefish-compatible server.`,
      metaRes.status,
    );
  }
  const metaPayload = (await safeReadJson(metaRes)) as {
    name?: unknown;
    shortName?: unknown;
    version?: unknown;
    maxNoteTextLength?: unknown;
    uri?: unknown;
  } | null;
  if (!metaPayload || typeof metaPayload !== 'object' || Array.isArray(metaPayload)) {
    throw new MisskeyProxyValidationError(
      'Server returned an invalid /api/meta payload; verify this is a Misskey-compatible instance.',
      502,
    );
  }

  const instanceName =
    (typeof metaPayload.name === 'string' && metaPayload.name.trim()) ||
    (typeof metaPayload.shortName === 'string' && metaPayload.shortName.trim()) ||
    new URL(serverOrigin).host;
  const serverVersion =
    typeof metaPayload.version === 'string' && metaPayload.version.trim()
      ? metaPayload.version.trim()
      : null;
  const maxNoteTextLength = normalizeMaxNoteTextLength(metaPayload.maxNoteTextLength);

  // 2. Verify API Bearer token and authenticated user profile via POST /api/i
  const meRes = await handleMisskeyProxyRequest(
    new Request(`${proxyBase}/api/i`, {
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
      },
      method: 'POST',
      body: JSON.stringify({}),
    }),
    proxyOptions,
  );
  if (!meRes.ok) {
    const detail = await readErrorSummary(meRes);
    const hint =
      meRes.status === 401 || meRes.status === 403
        ? 'Invalid Misskey API token or insufficient permissions'
        : `Failed to verify Misskey account via /api/i (HTTP ${meRes.status})`;
    throw new MisskeyProxyValidationError(`${hint}${detail ? `: ${detail}` : ''}.`, meRes.status);
  }

  const mePayload = (await safeReadJson(meRes)) as {
    id?: unknown;
    username?: unknown;
    name?: unknown;
    avatarUrl?: unknown;
  } | null;
  if (
    !mePayload ||
    typeof mePayload.id !== 'string' ||
    !mePayload.id.trim() ||
    typeof mePayload.username !== 'string' ||
    !mePayload.username.trim()
  ) {
    throw new MisskeyProxyValidationError(
      'Server returned an invalid /api/i account profile.',
      502,
    );
  }

  return {
    serverUrl,
    serverOrigin,
    instanceName,
    serverVersion,
    maxNoteTextLength,
    userId: mePayload.id.trim(),
    username: mePayload.username.trim(),
    userDisplayName:
      typeof mePayload.name === 'string' && mePayload.name.trim() ? mePayload.name.trim() : null,
    avatarUrl:
      typeof mePayload.avatarUrl === 'string' && mePayload.avatarUrl.trim()
        ? mePayload.avatarUrl.trim()
        : null,
  };
}

async function safeReadJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function readErrorSummary(response: Response): Promise<string> {
  try {
    const text = (await response.text()).trim();
    if (!text) return '';
    try {
      const parsed = JSON.parse(text) as {
        message?: unknown;
        error?: { message?: unknown; code?: unknown } | string;
      };
      if (parsed.error && typeof parsed.error === 'object') {
        if (typeof parsed.error.message === 'string' && parsed.error.message.trim()) {
          return parsed.error.message.trim().slice(0, 160);
        }
        if (typeof parsed.error.code === 'string' && parsed.error.code.trim()) {
          return parsed.error.code.trim().slice(0, 160);
        }
      }
      if (typeof parsed.message === 'string' && parsed.message.trim()) {
        return parsed.message.trim().slice(0, 160);
      }
      if (typeof parsed.error === 'string' && parsed.error.trim()) {
        return parsed.error.trim().slice(0, 160);
      }
    } catch {
      // Plain text error body
    }
    return text.slice(0, 160);
  } catch {
    return '';
  }
}

function isBlockedHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  if (!normalized) {
    return true;
  }
  if (BLOCKED_METADATA_HOSTS.has(normalized)) {
    return true;
  }
  if (normalized.endsWith('.invalid')) {
    return true;
  }
  if (normalized.startsWith('169.254.')) {
    return true;
  }
  if (
    normalized.startsWith('[fe80:') ||
    normalized.startsWith('fe80:') ||
    normalized.startsWith('[::ffff:a9fe:')
  ) {
    return true;
  }
  return false;
}

function isMediaContentType(contentType: null | string): boolean {
  if (!contentType) {
    return false;
  }
  const lower = contentType.trim().toLowerCase();
  return lower.startsWith('audio/') || lower.startsWith('image/') || lower.startsWith('video/');
}
