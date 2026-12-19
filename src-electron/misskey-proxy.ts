import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const MISSKEY_PROXY_PREFIX = '/_misskey_proxy';
export const INTERNAL_MISSKEY_COMPANION_ORIGIN = 'https://misskey.invalid';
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
] as const;

const FORWARDED_REQUEST_HEADERS = [
  'accept',
  'accept-language',
  ...CREDENTIAL_REQUEST_HEADERS,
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
  readonly getApiTokenForOrigin?: (origin: string) => string | null | undefined;
  readonly rendererOrigin: string;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}

export interface ParsedMisskeyProxyTarget {
  readonly targetOrigin: string;
  readonly targetUrl: URL;
}

export class MisskeyProxyValidationError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'MisskeyProxyValidationError';
    this.statusCode = statusCode;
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
  const cleanSubpath = parsed.pathname.replace(/\/+$/u, '').replace(/\/api$/iu, '');
  const subpath = cleanSubpath === '/' ? '' : cleanSubpath;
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
  };
}

export class MisskeyServerOriginAllowlist {
  private readonly origins = new Set<string>();
  private readonly storageFilePath: null | string;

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

  async allowOrigin(rawUrl: string): Promise<string> {
    const canonical = validateMisskeyServerOrigin(rawUrl);
    if (!this.origins.has(canonical)) {
      this.origins.add(canonical);
      await this.persist();
    }
    return canonical;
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
    if (!this.storageFilePath) {
      return;
    }
    try {
      const raw = await readFile(this.storageFilePath, 'utf8');
      const parsed = JSON.parse(raw) as { origins?: unknown };
      if (!Array.isArray(parsed?.origins)) {
        return;
      }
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
      // Allowlist file does not exist yet on fresh install.
    }
  }

  async syncOrigins(rawUrls: readonly string[]): Promise<readonly string[]> {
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
  }

  async clear(): Promise<void> {
    this.origins.clear();
    await this.persist();
  }

  private async persist(): Promise<void> {
    if (!this.storageFilePath) {
      return;
    }
    const dir = path.dirname(this.storageFilePath);
    await mkdir(dir, { mode: 0o700, recursive: true });
    await writeFile(
      this.storageFilePath,
      `${JSON.stringify({ origins: this.list() }, null, 2)}\n`,
      { encoding: 'utf8', mode: 0o600 },
    );
  }
}

interface StoredConnectionFilePayload {
  readonly serverUrl?: unknown;
  readonly apiToken?: unknown;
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

  constructor(
    private readonly storageFilePath: string | null,
    private readonly allowlist: MisskeyServerOriginAllowlist,
    private readonly cipher?: MisskeySecretCipher,
  ) {}

  get(): MisskeyConnectionProfile | null {
    return this.profile;
  }

  getPublicProfile(): MisskeyPublicConnectionProfile | null {
    return this.profile ? toPublicConnectionProfile(this.profile) : null;
  }

  getApiTokenForOrigin(origin: string): string | null {
    if (!this.profile) {
      return null;
    }
    try {
      const canonical = validateMisskeyServerOrigin(origin);
      return canonical === this.profile.serverOrigin ? this.profile.apiToken : null;
    } catch {
      return null;
    }
  }

  async load(): Promise<MisskeyConnectionProfile | null> {
    if (!this.storageFilePath) {
      return this.profile;
    }
    try {
      const raw = await readFile(this.storageFilePath, 'utf8');
      const parsed = JSON.parse(raw) as StoredConnectionFilePayload;
      const serverUrl = normalizeMisskeyServerUrl(
        typeof parsed?.serverUrl === 'string' ? parsed.serverUrl : '',
      );
      const serverOrigin = new URL(serverUrl).origin;

      let apiToken = '';
      if (
        typeof parsed?.apiTokenEncrypted === 'string' &&
        parsed.apiTokenEncrypted.trim() &&
        this.cipher?.isAvailable()
      ) {
        apiToken = validateMisskeyApiToken(this.cipher.decrypt(parsed.apiTokenEncrypted));
      } else if (typeof parsed?.apiToken === 'string' && parsed.apiToken.trim()) {
        apiToken = validateMisskeyApiToken(parsed.apiToken);
      } else {
        this.profile = null;
        return null;
      }

      this.profile = {
        serverUrl,
        serverOrigin,
        apiToken,
        instanceName:
          typeof parsed.instanceName === 'string' && parsed.instanceName.trim()
            ? parsed.instanceName.trim()
            : null,
        serverVersion:
          typeof parsed.serverVersion === 'string' && parsed.serverVersion.trim()
            ? parsed.serverVersion.trim()
            : null,
        maxNoteTextLength: normalizeMaxNoteTextLength(parsed.maxNoteTextLength),
        userId:
          typeof parsed.userId === 'string' && parsed.userId.trim()
            ? parsed.userId.trim()
            : null,
        username:
          typeof parsed.username === 'string' && parsed.username.trim()
            ? parsed.username.trim()
            : null,
        userDisplayName:
          typeof parsed.userDisplayName === 'string' && parsed.userDisplayName.trim()
            ? parsed.userDisplayName.trim()
            : null,
        avatarUrl:
          typeof parsed.avatarUrl === 'string' && parsed.avatarUrl.trim()
            ? parsed.avatarUrl.trim()
            : null,
        connectedAt:
          typeof parsed.connectedAt === 'string' && parsed.connectedAt.trim()
            ? parsed.connectedAt.trim()
            : new Date().toISOString(),
      };
      await this.allowlist.syncOrigins([serverOrigin]);
      return this.profile;
    } catch {
      this.profile = null;
      return null;
    }
  }

  async save(input: {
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
  }): Promise<MisskeyConnectionProfile> {
    const serverUrl = normalizeMisskeyServerUrl(input.serverUrl);
    const serverOrigin = new URL(serverUrl).origin;
    const apiToken = validateMisskeyApiToken(input.apiToken);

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
        typeof input.username === 'string' && input.username.trim() ? input.username.trim() : null,
      userDisplayName:
        typeof input.userDisplayName === 'string' && input.userDisplayName.trim()
          ? input.userDisplayName.trim()
          : null,
      avatarUrl:
        typeof input.avatarUrl === 'string' && input.avatarUrl.trim()
          ? input.avatarUrl.trim()
          : null,
      connectedAt: input.connectedAt ?? new Date().toISOString(),
    };

    this.profile = next;
    await this.allowlist.syncOrigins([serverOrigin]);

    if (this.storageFilePath) {
      const dir = path.dirname(this.storageFilePath);
      await mkdir(dir, { mode: 0o700, recursive: true });
      const encrypted = this.cipher?.isAvailable() ? this.cipher.encrypt(apiToken) : null;
      const diskPayload = {
        serverUrl: next.serverUrl,
        ...(encrypted ? { apiTokenEncrypted: encrypted } : { apiToken: next.apiToken }),
        instanceName: next.instanceName,
        serverVersion: next.serverVersion,
        maxNoteTextLength: next.maxNoteTextLength,
        userId: next.userId,
        username: next.username,
        userDisplayName: next.userDisplayName,
        avatarUrl: next.avatarUrl,
        connectedAt: next.connectedAt,
      };
      await writeFile(
        this.storageFilePath,
        `${JSON.stringify(diskPayload, null, 2)}\n`,
        { encoding: 'utf8', mode: 0o600 },
      );
    }

    return next;
  }

  async clear(): Promise<void> {
    this.profile = null;
    await this.allowlist.clear();
    if (this.storageFilePath) {
      await rm(this.storageFilePath, { force: true });
    }
  }
}

const MAX_STAGED_DRAFTS = 100;

export class MisskeyDraftStore {
  private drafts: MisskeyStagedDraft[] = [];

  constructor(private readonly storageFilePath: string | null) {}

  list(serverOrigin?: string): readonly MisskeyStagedDraft[] {
    if (!serverOrigin) {
      return [...this.drafts];
    }
    return this.drafts.filter((draft) => draft.serverOrigin === serverOrigin);
  }

  async load(): Promise<readonly MisskeyStagedDraft[]> {
    if (!this.storageFilePath) {
      return this.list();
    }
    try {
      const raw = await readFile(this.storageFilePath, 'utf8');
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
  }

  async add(input: {
    readonly serverOrigin: string;
    readonly text: string;
    readonly cw?: string | null;
    readonly visibility?: MisskeyNoteVisibility;
    readonly localOnly?: boolean;
    readonly replyId?: string | null;
    readonly source: 'user' | 'integration';
  }): Promise<MisskeyStagedDraft> {
    const serverOrigin = validateMisskeyServerOrigin(input.serverOrigin);
    const text = input.text.trim();
    if (!text) {
      throw new MisskeyProxyValidationError('Draft text cannot be empty.');
    }
    const cw = typeof input.cw === 'string' && input.cw.trim() ? input.cw.trim().slice(0, 512) : null;
    const visibility: MisskeyNoteVisibility =
      input.visibility && VALID_VISIBILITIES.has(input.visibility) ? input.visibility : 'public';
    const replyId =
      typeof input.replyId === 'string' && input.replyId.trim() ? input.replyId.trim().slice(0, 128) : null;

    const draft: MisskeyStagedDraft = {
      id: `draft_${randomUUID()}`,
      serverOrigin,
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
  }

  async remove(draftId: string): Promise<boolean> {
    const before = this.drafts.length;
    this.drafts = this.drafts.filter((item) => item.id !== draftId);
    if (this.drafts.length === before) {
      return false;
    }
    await this.persist();
    return true;
  }

  async clear(): Promise<void> {
    this.drafts = [];
    if (this.storageFilePath) {
      await rm(this.storageFilePath, { force: true });
    }
  }

  private async persist(): Promise<void> {
    if (!this.storageFilePath) {
      return;
    }
    const dir = path.dirname(this.storageFilePath);
    await mkdir(dir, { mode: 0o700, recursive: true });
    await writeFile(
      this.storageFilePath,
      `${JSON.stringify({ drafts: this.drafts }, null, 2)}\n`,
      { encoding: 'utf8', mode: 0o600 },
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
  const restPath = restSegments.length > 0 ? `/${restSegments.join('/')}` : '/';

  const targetUrl = new URL(targetOrigin);
  targetUrl.pathname = restPath;
  targetUrl.search = requestUrl.search;

  if (targetUrl.origin !== targetOrigin) {
    throw new MisskeyProxyValidationError('Resolved target URL escaped target origin.');
  }

  return { targetOrigin, targetUrl };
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

  const forwardedHeaders = new Headers();
  for (const headerName of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(headerName);
    if (value && !hasControlChars(value)) {
      forwardedHeaders.set(headerName, value);
    }
  }

  // Inject configured Misskey Bearer token strictly in main process for the configured origin.
  const storedToken = options.getApiTokenForOrigin?.(parsedTarget.targetOrigin);
  if (storedToken && !hasControlChars(storedToken)) {
    forwardedHeaders.set('authorization', `Bearer ${storedToken}`);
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
  const bufferedBody = hasBody && request.body ? await request.arrayBuffer() : undefined;

  let currentUrl = parsedTarget.targetUrl;
  let currentMethod = method;
  let currentBody = bufferedBody;
  let upstream: Response | undefined;

  try {
    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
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
      if (!locationHeader || hop === MAX_REDIRECT_HOPS) {
        return Response.json(
          { error: 'Upstream Misskey server returned an invalid or excessive redirect.' },
          { status: 502 },
        );
      }

      let nextUrl: URL;
      try {
        nextUrl = new URL(locationHeader, currentUrl);
        validateMisskeyServerOrigin(nextUrl.origin);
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
        upstream.status === 303 ||
        ((upstream.status === 301 || upstream.status === 302) && currentMethod === 'POST')
      ) {
        currentMethod = 'GET';
        currentBody = undefined;
        forwardedHeaders.delete('content-type');
      }

      if (nextUrl.origin !== currentUrl.origin) {
        if (currentBody !== undefined || (currentMethod !== 'GET' && currentMethod !== 'HEAD')) {
          return Response.json(
            { error: 'Upstream cross-origin redirect with request body is forbidden.' },
            { status: 403 },
          );
        }
        for (const headerName of CREDENTIAL_REQUEST_HEADERS) {
          forwardedHeaders.delete(headerName);
        }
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
  readonly timeoutMs?: number;
}): Promise<VerifiedMisskeyConnection> {
  const serverUrl = normalizeMisskeyServerUrl(options.serverUrl);
  const serverOrigin = new URL(serverUrl).origin;
  const apiToken = validateMisskeyApiToken(options.apiToken);

  const allowlist = new MisskeyServerOriginAllowlist(null, [serverOrigin]);
  const proxyBase = encodeMisskeyProxyBaseUrl(serverUrl, INTERNAL_MISSKEY_COMPANION_ORIGIN);
  const proxyOptions: MisskeyProxyHandlerOptions = {
    allowlist,
    fetchImpl: options.fetchImpl,
    getApiTokenForOrigin: (origin) => (origin === serverOrigin ? apiToken : null),
    rendererOrigin: INTERNAL_MISSKEY_COMPANION_ORIGIN,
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
