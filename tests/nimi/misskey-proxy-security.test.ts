import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import {
  encodeMisskeyProxyBaseUrl,
  handleMisskeyProxyRequest,
  INTERNAL_MISSKEY_COMPANION_ORIGIN,
  MisskeyServerOriginAllowlist,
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
});
