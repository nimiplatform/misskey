import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import {
  encodeMisskeyProxyBaseUrl,
  handleMisskeyProxyRequest,
  INTERNAL_MISSKEY_COMPANION_ORIGIN,
  MISSKEY_CONNECTION_ID_HEADER,
  MisskeyServerOriginAllowlist,
  parseCanonicalPathSegments,
  parseMisskeyProxyRequestUrl,
  validateMisskeyServerOrigin,
} from '../../src-electron/misskey-proxy';

describe('Misskey scoped main-process proxy security boundaries', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it('rejects non-HTTP(S) schemes, cloud metadata endpoints, link-local hosts, embedded credentials, and control chars', () => {
    expect(validateMisskeyServerOrigin('http://127.0.0.1:3000/api')).toBe('http://127.0.0.1:3000');
    expect(validateMisskeyServerOrigin('http://192.168.1.20:3000')).toBe('http://192.168.1.20:3000');
    expect(validateMisskeyServerOrigin('https://misskey.io')).toBe('https://misskey.io');
    expect(validateMisskeyServerOrigin('http://[::1]:3000')).toBe('http://[::1]:3000');

    expect(() => validateMisskeyServerOrigin('file:///C:/Windows/win.ini')).toThrow();
    expect(() => validateMisskeyServerOrigin('ftp://127.0.0.1:21')).toThrow();
    expect(() => validateMisskeyServerOrigin('http://169.254.169.254/latest/meta-data')).toThrow(
      /blocked/i,
    );
    expect(() => validateMisskeyServerOrigin('http://[fd00:ec2::254]/latest')).toThrow(/blocked/i);
    expect(() =>
      validateMisskeyServerOrigin('http://metadata.google.internal/computeMetadata/v1/'),
    ).toThrow(/blocked/i);
    expect(() => validateMisskeyServerOrigin('http://[fe80::1]:3000')).toThrow(/blocked/i);
    expect(() => validateMisskeyServerOrigin('http://user:pass@127.0.0.1:3000')).toThrow(
      /credentials/i,
    );
    expect(() => validateMisskeyServerOrigin('http://127.0.0.1:3000/\u0000evil')).toThrow();
    expect(() => validateMisskeyServerOrigin('https://misskey.invalid/')).toThrow(/blocked/i);

    const ipv6Encoded = encodeMisskeyProxyBaseUrl(
      'http://[::1]:3000',
      INTERNAL_MISSKEY_COMPANION_ORIGIN,
    );
    const parsed = parseMisskeyProxyRequestUrl(new URL(`${ipv6Encoded}/api/notes/timeline`));
    expect(parsed.targetOrigin).toBe('http://[::1]:3000');
    expect(parsed.targetUrl.href).toBe('http://[::1]:3000/api/notes/timeline');
  });

  it('rejects arbitrary unconfigured hosts and cross-site requests with 403 (0 requests forwarded)', async () => {
    let unconfiguredHits = 0;
    const unconfiguredServer = http.createServer((_req, res) => {
      unconfiguredHits += 1;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ leaked: true }));
    });
    await new Promise<void>((resolve) =>
      unconfiguredServer.listen(0, '127.0.0.1', () => resolve()),
    );
    cleanups.push(
      () => new Promise<void>((resolve) => unconfiguredServer.close(() => resolve())),
    );
    const unconfiguredPort = (unconfiguredServer.address() as { port: number }).port;
    const unconfiguredOrigin = `http://127.0.0.1:${unconfiguredPort}`;

    // Allowlist contains a completely different origin
    const allowlist = new MisskeyServerOriginAllowlist(null, ['http://127.0.0.1:3000']);
    const unconfiguredProxyUrl = `${encodeMisskeyProxyBaseUrl(
      unconfiguredOrigin,
      INTERNAL_MISSKEY_COMPANION_ORIGIN,
    )}/api/i`;

    const unconfiguredRes = await handleMisskeyProxyRequest(
      new Request(unconfiguredProxyUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      }),
      {
        allowlist,
        rendererOrigin: INTERNAL_MISSKEY_COMPANION_ORIGIN,
      },
    );
    expect(unconfiguredRes.status).toBe(403);
    expect(unconfiguredHits).toBe(0);

    // Cross-site request to an allowlisted origin must also return 403
    const crossSiteRes = await handleMisskeyProxyRequest(
      new Request(`${INTERNAL_MISSKEY_COMPANION_ORIGIN}/_misskey_proxy/http/127.0.0.1:3000/api/i`, {
        method: 'POST',
        headers: {
          origin: 'https://evil.example',
          'sec-fetch-site': 'cross-site',
          'content-type': 'application/json',
        },
        body: '{}',
      }),
      {
        allowlist,
        rendererOrigin: INTERNAL_MISSKEY_COMPANION_ORIGIN,
      },
    );
    expect(crossSiteRes.status).toBe(403);
  });

  it('blocks SSRF redirects to cloud metadata or unconfigured origins with 403', async () => {
    const sourceServer = http.createServer((req, res) => {
      if (req.url === '/redirect-metadata') {
        res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' });
        res.end();
        return;
      }
      if (req.url === '/redirect-unconfigured') {
        res.writeHead(302, { Location: 'http://127.0.0.1:65432/secret' });
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => sourceServer.listen(0, '127.0.0.1', () => resolve()));
    cleanups.push(() => new Promise<void>((resolve) => sourceServer.close(() => resolve())));
    const sourcePort = (sourceServer.address() as { port: number }).port;
    const sourceOrigin = `http://127.0.0.1:${sourcePort}`;

    const allowlist = new MisskeyServerOriginAllowlist(null, [sourceOrigin]);
    const proxyBase = encodeMisskeyProxyBaseUrl(sourceOrigin, INTERNAL_MISSKEY_COMPANION_ORIGIN);

    const metaRes = await handleMisskeyProxyRequest(new Request(`${proxyBase}/redirect-metadata`), {
      allowlist,
      rendererOrigin: INTERNAL_MISSKEY_COMPANION_ORIGIN,
    });
    expect(metaRes.status).toBe(403);

    const unconfiguredRedirectRes = await handleMisskeyProxyRequest(
      new Request(`${proxyBase}/redirect-unconfigured`),
      {
        allowlist,
        rendererOrigin: INTERNAL_MISSKEY_COMPANION_ORIGIN,
      },
    );
    expect(unconfiguredRedirectRes.status).toBe(403);
  });

  it('strips Authorization and Cookie headers on bodyless cross-origin redirects', async () => {
    let seenHeaders: Record<string, string | undefined> = {};

    const targetServer = http.createServer((req, res) => {
      seenHeaders = {
        authorization: req.headers.authorization,
        cookie: req.headers.cookie,
        'x-api-key': req.headers['x-api-key'] as string | undefined,
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    await new Promise<void>((resolve) => targetServer.listen(0, '127.0.0.1', () => resolve()));
    cleanups.push(() => new Promise<void>((resolve) => targetServer.close(() => resolve())));
    const targetPort = (targetServer.address() as { port: number }).port;
    const targetOrigin = `http://127.0.0.1:${targetPort}`;

    const sourceServer = http.createServer((_req, res) => {
      res.writeHead(302, { Location: `${targetOrigin}/files/public-media.png` });
      res.end();
    });
    await new Promise<void>((resolve) => sourceServer.listen(0, '127.0.0.1', () => resolve()));
    cleanups.push(() => new Promise<void>((resolve) => sourceServer.close(() => resolve())));
    const sourcePort = (sourceServer.address() as { port: number }).port;
    const sourceOrigin = `http://127.0.0.1:${sourcePort}`;

    const allowlist = new MisskeyServerOriginAllowlist(null, [sourceOrigin, targetOrigin]);
    const proxyBase = encodeMisskeyProxyBaseUrl(sourceOrigin, INTERNAL_MISSKEY_COMPANION_ORIGIN);

    const res = await handleMisskeyProxyRequest(
      new Request(`${proxyBase}/files/redirect-get`, {
        method: 'GET',
        headers: {
          cookie: 'mk_session=sensitive-cookie',
        },
      }),
      {
        allowlist,
        getApiTokenForOrigin: (origin) =>
          origin === sourceOrigin ? 'secret-misskey-bearer-token' : null,
        rendererOrigin: INTERNAL_MISSKEY_COMPANION_ORIGIN,
      },
    );

    expect(res.status).toBe(200);
    expect(seenHeaders.authorization).toBeUndefined();
    expect(seenHeaders.cookie).toBeUndefined();
    expect(seenHeaders['x-api-key']).toBeUndefined();
  });

  it('fails closed (403, 0 bytes forwarded) on cross-origin 307 and 308 POST redirects carrying a request body, while stripping credentials on 303 POST->GET', async () => {
    let targetHitCount = 0;
    let targetBytesReceived = 0;
    let lastTargetMethod: string | undefined;
    let lastTargetHeaders: Record<string, string | undefined> = {};

    const targetServer = http.createServer((req, res) => {
      targetHitCount += 1;
      lastTargetMethod = req.method;
      lastTargetHeaders = {
        authorization: req.headers.authorization,
        cookie: req.headers.cookie,
      };
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        targetBytesReceived += Buffer.concat(chunks).length;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      });
    });
    await new Promise<void>((resolve) => targetServer.listen(0, '127.0.0.1', () => resolve()));
    cleanups.push(() => new Promise<void>((resolve) => targetServer.close(() => resolve())));
    const targetPort = (targetServer.address() as { port: number }).port;
    const targetOrigin = `http://127.0.0.1:${targetPort}`;

    const sourceServer = http.createServer((req, res) => {
      if (req.url === '/redirect-307') {
        res.writeHead(307, { Location: `${targetOrigin}/api/notes/create` });
        res.end();
        return;
      }
      if (req.url === '/redirect-308') {
        res.writeHead(308, { Location: `${targetOrigin}/api/notes/create` });
        res.end();
        return;
      }
      if (req.url === '/redirect-303') {
        res.writeHead(303, { Location: `${targetOrigin}/healthz` });
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => sourceServer.listen(0, '127.0.0.1', () => resolve()));
    cleanups.push(() => new Promise<void>((resolve) => sourceServer.close(() => resolve())));
    const sourcePort = (sourceServer.address() as { port: number }).port;
    const sourceOrigin = `http://127.0.0.1:${sourcePort}`;

    const allowlist = new MisskeyServerOriginAllowlist(null, [sourceOrigin, targetOrigin]);
    const proxyBase = encodeMisskeyProxyBaseUrl(sourceOrigin, INTERNAL_MISSKEY_COMPANION_ORIGIN);

    for (const pathSegment of ['/redirect-307', '/redirect-308']) {
      const res = await handleMisskeyProxyRequest(
        new Request(`${proxyBase}${pathSegment}`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: 'session=secret',
            origin: INTERNAL_MISSKEY_COMPANION_ORIGIN,
          },
          body: JSON.stringify({ text: 'Private note payload that must never cross origins' }),
        }),
        {
          allowlist,
          getApiTokenForOrigin: (origin) => (origin === sourceOrigin ? 'secret-token-123' : null),
          rendererOrigin: INTERNAL_MISSKEY_COMPANION_ORIGIN,
        },
      );
      expect(res.status).toBe(403);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe('Upstream cross-origin redirect with request body is forbidden.');
    }

    // Zero hits & zero bytes forwarded across both 307 and 308
    expect(targetHitCount).toBe(0);
    expect(targetBytesReceived).toBe(0);

    // Cross-origin 303 converts POST -> bodyless GET and strips Authorization & Cookie
    const seeOtherRes = await handleMisskeyProxyRequest(
      new Request(`${proxyBase}/redirect-303`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: 'session=secret',
          origin: INTERNAL_MISSKEY_COMPANION_ORIGIN,
        },
        body: JSON.stringify({ text: 'Converted to bodyless GET' }),
      }),
      {
        allowlist,
        getApiTokenForOrigin: (origin) => (origin === sourceOrigin ? 'secret-token-123' : null),
        rendererOrigin: INTERNAL_MISSKEY_COMPANION_ORIGIN,
      },
    );
    expect(seeOtherRes.status).toBe(200);
    expect(targetHitCount).toBe(1);
    expect(targetBytesReceived).toBe(0);
    expect(lastTargetMethod).toBe('GET');
    expect(lastTargetHeaders.authorization).toBeUndefined();
    expect(lastTargetHeaders.cookie).toBeUndefined();
  });

  it('injects auth ONLY in main process bound to origin + connectionId, strips renderer auth headers & body i tokens, and enforces base path / traversal checks', async () => {
    const receivedRequests: Array<{
      path: string;
      authorization: string | undefined;
      cookie: string | undefined;
      xApiKey: string | undefined;
      proxyAuth: string | undefined;
      body: Record<string, unknown>;
    }> = [];

    const upstreamServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let parsedBody: Record<string, unknown> = {};
        try {
          parsedBody = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
        } catch {
          parsedBody = {};
        }
        receivedRequests.push({
          path: req.url || '/',
          authorization: req.headers.authorization,
          cookie: req.headers.cookie,
          xApiKey: req.headers['x-api-key'] as string | undefined,
          proxyAuth: req.headers['proxy-authorization'],
          body: parsedBody,
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      });
    });
    await new Promise<void>((resolve) => upstreamServer.listen(0, '127.0.0.1', () => resolve()));
    cleanups.push(() => new Promise<void>((resolve) => upstreamServer.close(() => resolve())));
    const port = (upstreamServer.address() as { port: number }).port;
    const serverOrigin = `http://127.0.0.1:${port}`;
    const serverBaseUrl = `${serverOrigin}/misskey`;

    const allowlist = new MisskeyServerOriginAllowlist(null, [serverOrigin]);
    const proxyBase = encodeMisskeyProxyBaseUrl(serverBaseUrl, INTERNAL_MISSKEY_COMPANION_ORIGIN);
    let activeConnectionId: string | null = 'conn-session-alpha';

    const proxyOptions = {
      allowlist,
      getActiveConnectionId: () => activeConnectionId,
      getActiveServerBasePath: (origin: string) => (origin === serverOrigin ? '/misskey' : null),
      getApiTokenForOrigin: (origin: string, connectionId?: string) =>
        origin === serverOrigin && connectionId === activeConnectionId
          ? 'main-process-secret-token'
          : null,
      rendererOrigin: INTERNAL_MISSKEY_COMPANION_ORIGIN,
    };

    // 1. Valid request: renderer spoofed Authorization, Cookie, X-Api-Key, Proxy-Authorization, and JSON body `i` MUST be stripped; ONLY main-process Bearer token is sent.
    const validRes = await handleMisskeyProxyRequest(
      new Request(`${proxyBase}/api/notes/timeline`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer renderer-spoofed-token',
          cookie: 'renderer_cookie=bad',
          'x-api-key': 'renderer-spoofed-key',
          'proxy-authorization': 'Basic spoofed',
          [MISSKEY_CONNECTION_ID_HEADER]: 'conn-session-alpha',
        },
        body: JSON.stringify({ i: 'renderer-spoofed-misskey-i', limit: 10 }),
      }),
      proxyOptions,
    );
    expect(validRes.status).toBe(200);
    expect(receivedRequests).toHaveLength(1);
    expect(receivedRequests[0].authorization).toBe('Bearer main-process-secret-token');
    expect(receivedRequests[0].cookie).toBeUndefined();
    expect(receivedRequests[0].xApiKey).toBeUndefined();
    expect(receivedRequests[0].proxyAuth).toBeUndefined();
    expect(receivedRequests[0].body).toEqual({ limit: 10 });
    expect('i' in receivedRequests[0].body).toBe(false);

    // 2. Stale connectionId after switch -> 409 Conflict, 0 upstream hits
    activeConnectionId = 'conn-session-beta';
    const staleRes = await handleMisskeyProxyRequest(
      new Request(`${proxyBase}/api/notes/timeline`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [MISSKEY_CONNECTION_ID_HEADER]: 'conn-session-alpha',
        },
        body: JSON.stringify({ limit: 5 }),
      }),
      proxyOptions,
    );
    expect(staleRes.status).toBe(409);
    expect(receivedRequests).toHaveLength(1);

    // 3. Missing connectionId on POST /api/* when active session binding is enabled -> 409 Conflict
    const missingHeaderRes = await handleMisskeyProxyRequest(
      new Request(`${proxyBase}/api/notes/timeline`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ limit: 5 }),
      }),
      proxyOptions,
    );
    expect(missingHeaderRes.status).toBe(409);
    expect(receivedRequests).toHaveLength(1);

    // 4. Path outside configured /misskey base path -> 403 Forbidden
    const rootProxyBase = encodeMisskeyProxyBaseUrl(serverOrigin, INTERNAL_MISSKEY_COMPANION_ORIGIN);
    const outsideBaseRes = await handleMisskeyProxyRequest(
      new Request(`${rootProxyBase}/admin/secret`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [MISSKEY_CONNECTION_ID_HEADER]: 'conn-session-beta',
        },
        body: '{}',
      }),
      proxyOptions,
    );
    expect(outsideBaseRes.status).toBe(403);
    expect(receivedRequests).toHaveLength(1);

    // 5. Traversal segment (%2e%2e / %2f) -> 400 Bad Request; base-path escape via dot normalization -> 403 Forbidden
    expect(() => parseCanonicalPathSegments('/api/%2e%2e/secret')).toThrow(/dot traversal/i);

    const encodedSeparatorRes = await handleMisskeyProxyRequest(
      new Request(`${proxyBase}/api/notes%2f..%2fsecret`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [MISSKEY_CONNECTION_ID_HEADER]: 'conn-session-beta',
        },
        body: '{}',
      }),
      proxyOptions,
    );
    expect(encodedSeparatorRes.status).toBe(400);
    expect(receivedRequests).toHaveLength(1);

    const escapedBaseRes = await handleMisskeyProxyRequest(
      new Request(`${proxyBase}/api/%2e%2e/%2e%2e/admin/secret`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [MISSKEY_CONNECTION_ID_HEADER]: 'conn-session-beta',
        },
        body: '{}',
      }),
      proxyOptions,
    );
    expect(escapedBaseRes.status).toBe(403);
    expect(receivedRequests).toHaveLength(1);

    // 6. Disconnected (activeConnectionId === null) -> 401 Unauthorized, 0 upstream hits
    activeConnectionId = null;
    const disconnectedRes = await handleMisskeyProxyRequest(
      new Request(`${proxyBase}/api/notes/timeline`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [MISSKEY_CONNECTION_ID_HEADER]: 'conn-session-beta',
        },
        body: '{}',
      }),
      proxyOptions,
    );
    expect(disconnectedRes.status).toBe(401);
    expect(receivedRequests).toHaveLength(1);
  });

  it('strips credential query params (i, token, api_key, access_token) on cross-origin redirects and unconditionally rejects GET 307/308 cross-origin redirects', async () => {
    const targetHits: Array<{
      url: string;
      authorization: string | undefined;
      cookie: string | undefined;
    }> = [];

    const targetServer = http.createServer((req, res) => {
      targetHits.push({
        url: req.url || '/',
        authorization: req.headers.authorization,
        cookie: req.headers.cookie,
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    await new Promise<void>((resolve) => targetServer.listen(0, '127.0.0.1', () => resolve()));
    cleanups.push(() => new Promise<void>((resolve) => targetServer.close(() => resolve())));
    const targetPort = (targetServer.address() as { port: number }).port;
    const targetOrigin = `http://127.0.0.1:${targetPort}`;

    const sourceServer = http.createServer((req, res) => {
      const pathname = (req.url || '/').split('?')[0];
      if (pathname === '/redirect-302-query') {
        res.writeHead(302, {
          Location: `${targetOrigin}/media/card.png?i=misskey-secret-i&token=tok-123&api_key=key-456&access_token=acc-789&leaked=misskey-secret-i&keep=safe`,
        });
        res.end();
        return;
      }
      if (pathname === '/redirect-get-307') {
        res.writeHead(307, { Location: `${targetOrigin}/media/should-not-hit` });
        res.end();
        return;
      }
      if (pathname === '/redirect-get-308') {
        res.writeHead(308, { Location: `${targetOrigin}/media/should-not-hit` });
        res.end();
        return;
      }
      if (pathname === '/redirect-embedded-creds') {
        res.writeHead(302, { Location: `http://user:pass@127.0.0.1:${targetPort}/media` });
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => sourceServer.listen(0, '127.0.0.1', () => resolve()));
    cleanups.push(() => new Promise<void>((resolve) => sourceServer.close(() => resolve())));
    const sourcePort = (sourceServer.address() as { port: number }).port;
    const sourceOrigin = `http://127.0.0.1:${sourcePort}`;

    const allowlist = new MisskeyServerOriginAllowlist(null, [sourceOrigin, targetOrigin]);
    const proxyBase = encodeMisskeyProxyBaseUrl(sourceOrigin, INTERNAL_MISSKEY_COMPANION_ORIGIN);

    // 1. Bodyless GET 302 cross-origin redirect MUST strip i, token, api_key, access_token and auth headers
    const queryRedirectRes = await handleMisskeyProxyRequest(
      new Request(
        `${proxyBase}/redirect-302-query?i=misskey-secret-i&token=tok-123&api_key=key-456`,
        { method: 'GET' },
      ),
      {
        allowlist,
        getApiTokenForOrigin: (origin) => (origin === sourceOrigin ? 'secret-source-token' : null),
        rendererOrigin: INTERNAL_MISSKEY_COMPANION_ORIGIN,
      },
    );
    expect(queryRedirectRes.status).toBe(200);
    expect(targetHits).toHaveLength(1);
    const landed = new URL(targetHits[0].url, targetOrigin);
    expect(landed.searchParams.get('i')).toBeNull();
    expect(landed.searchParams.get('token')).toBeNull();
    expect(landed.searchParams.get('api_key')).toBeNull();
    expect(landed.searchParams.get('access_token')).toBeNull();
    expect(landed.searchParams.get('leaked')).toBeNull();
    expect(landed.searchParams.get('keep')).toBe('safe');
    expect(targetHits[0].authorization).toBeUndefined();
    expect(targetHits[0].cookie).toBeUndefined();

    // 2. GET 307 and GET 308 cross-origin redirects MUST be rejected with 403 (0 hits to targetServer)
    for (const pathSegment of ['/redirect-get-307', '/redirect-get-308']) {
      const res = await handleMisskeyProxyRequest(
        new Request(`${proxyBase}${pathSegment}`, { method: 'GET' }),
        {
          allowlist,
          getApiTokenForOrigin: (origin) =>
            origin === sourceOrigin ? 'secret-source-token' : null,
          rendererOrigin: INTERNAL_MISSKEY_COMPANION_ORIGIN,
        },
      );
      expect(res.status).toBe(403);
    }
    expect(targetHits).toHaveLength(1);

    // 3. Redirect with embedded credentials MUST be rejected with 403
    const embeddedCredRes = await handleMisskeyProxyRequest(
      new Request(`${proxyBase}/redirect-embedded-creds`, { method: 'GET' }),
      {
        allowlist,
        getApiTokenForOrigin: (origin) => (origin === sourceOrigin ? 'secret-source-token' : null),
        rendererOrigin: INTERNAL_MISSKEY_COMPANION_ORIGIN,
      },
    );
    expect(embeddedCredRes.status).toBe(403);
    expect(targetHits).toHaveLength(1);
  });

  it('blocks same-origin redirects that attempt to escape the configured instance base path', async () => {
    let outsideHits = 0;
    const server = http.createServer((req, res) => {
      if (req.url === '/misskey/api/redirect-escape') {
        res.writeHead(302, { Location: '/other-service/internal-secret' });
        res.end();
        return;
      }
      if (req.url === '/other-service/internal-secret') {
        outsideHits += 1;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ leaked: true }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const port = (server.address() as { port: number }).port;
    const origin = `http://127.0.0.1:${port}`;
    const allowlist = new MisskeyServerOriginAllowlist(null, [origin]);
    const proxyBase = encodeMisskeyProxyBaseUrl(`${origin}/misskey`, INTERNAL_MISSKEY_COMPANION_ORIGIN);

    const res = await handleMisskeyProxyRequest(
      new Request(`${proxyBase}/api/redirect-escape`, {
        method: 'GET',
      }),
      {
        allowlist,
        getActiveConnectionId: () => 'conn-1',
        getActiveServerBasePath: (o) => (o === origin ? '/misskey' : null),
        getApiTokenForOrigin: (o, connId) =>
          o === origin && connId === 'conn-1' ? 'secret-token' : null,
        rendererOrigin: INTERNAL_MISSKEY_COMPANION_ORIGIN,
      },
    );
    expect(res.status).toBe(403);
    expect(outsideHits).toBe(0);
  });
});
