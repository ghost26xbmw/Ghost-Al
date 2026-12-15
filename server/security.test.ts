import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { verifyFirebaseTokenWithKeySet, extractBearerToken } from './auth.ts';
import {
  DailyQuotaManager,
  getDailyQuotaLimit,
  getGlobalDailyCap,
  getKillSwitchReason,
  GlobalQuotaManager,
  isVideoStudioDisabled,
  isVideoStudioEnabled,
  PUBLIC_LAUNCH_GLOBAL_CAP_DEFAULTS,
  PUBLIC_LAUNCH_QUOTA_DEFAULTS,
} from './quotas.ts';
import {
  buildCspDirectives,
  CSP_DIRECTIVES,
  getIpRateLimitPerMin,
  getUserRateLimitPerMin,
  isAllowedOrigin,
  isLocalhostHost,
} from './security.ts';
import {
  DAILY_QUOTA_TTL_MS,
  identifyExpiredCounterDocNames,
  incrementFirestoreMonotonicCounter,
  RATE_WINDOW_TTL_MS,
} from './firestoreStore.ts';
import { detectInAppBrowser, detectIsIOSSafari } from '../src/utils/pwaDetect.ts';
import { diagnoseFirebaseAuthError } from '../src/utils/authErrors.ts';

test('verifyFirebaseTokenWithKeySet accepts valid Google-provider Firebase JWT and rejects invalid tokens', async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const publicJwk = await exportJWK(publicKey);
  publicJwk.kid = 'test-key-1';
  publicJwk.alg = 'RS256';
  publicJwk.use = 'sig';

  const jwks = createLocalJWKSet({ keys: [publicJwk] });
  const projectId = 'robotic-enterprise-1kpm1';

  const validJwt = await new SignJWT({
    email: 'ghost@example.com',
    email_verified: true,
    firebase: { sign_in_provider: 'google.com' },
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'test-key-1' })
    .setIssuer(`https://securetoken.google.com/${projectId}`)
    .setAudience(projectId)
    .setSubject('uid_google_123')
    .setIssuedAt()
    .setExpirationTime('10m')
    .sign(privateKey);

  const verified = await verifyFirebaseTokenWithKeySet(validJwt, projectId, jwks);
  assert.equal(verified.uid, 'uid_google_123');
  assert.equal(verified.email, 'ghost@example.com');
  assert.equal(verified.signInProvider, 'google.com');

  // Reject non-Google provider
  const passwordJwt = await new SignJWT({
    email: 'user@example.com',
    firebase: { sign_in_provider: 'password' },
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'test-key-1' })
    .setIssuer(`https://securetoken.google.com/${projectId}`)
    .setAudience(projectId)
    .setSubject('uid_pw_123')
    .setIssuedAt()
    .setExpirationTime('10m')
    .sign(privateKey);

  await assert.rejects(
    () => verifyFirebaseTokenWithKeySet(passwordJwt, projectId, jwks),
    /Google is required/
  );

  // Reject wrong audience
  const wrongAudJwt = await new SignJWT({
    firebase: { sign_in_provider: 'google.com' },
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'test-key-1' })
    .setIssuer(`https://securetoken.google.com/${projectId}`)
    .setAudience('other-project')
    .setSubject('uid_123')
    .setIssuedAt()
    .setExpirationTime('10m')
    .sign(privateKey);

  await assert.rejects(() => verifyFirebaseTokenWithKeySet(wrongAudJwt, projectId, jwks));

  // Reject empty or malformed token
  await assert.rejects(() => verifyFirebaseTokenWithKeySet('', projectId, jwks));
  assert.equal(extractBearerToken('Bearer abc.def.ghi'), 'abc.def.ghi');
  assert.equal(extractBearerToken('Basic xyz'), null);
});

test('DailyQuotaManager enforces per-user daily caps and resets on next UTC day', () => {
  const prevQuota = process.env.DAILY_IMAGE_QUOTA;
  process.env.DAILY_IMAGE_QUOTA = '2';

  try {
    const manager = new DailyQuotaManager();
    const day1 = Date.UTC(2026, 4, 10, 12, 0, 0);
    const day2 = Date.UTC(2026, 4, 11, 0, 1, 0);

    const r1 = manager.checkAndConsume('user_a', 'image', day1);
    assert.equal(r1.allowed, true);
    assert.equal(r1.remaining, 1);

    const r2 = manager.checkAndConsume('user_a', 'image', day1);
    assert.equal(r2.allowed, true);
    assert.equal(r2.remaining, 0);

    const r3 = manager.checkAndConsume('user_a', 'image', day1);
    assert.equal(r3.allowed, false);
    assert.equal(r3.remaining, 0);

    // Different user still allowed
    const other = manager.checkAndConsume('user_b', 'image', day1);
    assert.equal(other.allowed, true);

    // Next UTC day resets quota
    const reset = manager.checkAndConsume('user_a', 'image', day2);
    assert.equal(reset.allowed, true);
    assert.equal(reset.remaining, 1);
  } finally {
    if (prevQuota === undefined) delete process.env.DAILY_IMAGE_QUOTA;
    else process.env.DAILY_IMAGE_QUOTA = prevQuota;
  }
});

test('getKillSwitchReason disables Video Studio by default and pauses other features via env switches', () => {
  const prevGlobal = process.env.GHOST_KILL_SWITCH;
  const prevVideo = process.env.DISABLE_VIDEO_STUDIO;

  try {
    delete process.env.GHOST_KILL_SWITCH;
    delete process.env.DISABLE_VIDEO_STUDIO;
    assert.equal(getKillSwitchReason('chat'), null);
    assert.equal(isVideoStudioDisabled(), true);
    assert.equal(isVideoStudioEnabled(), false);
    assert.ok(getKillSwitchReason('video'));

    process.env.DISABLE_VIDEO_STUDIO = 'false';
    assert.equal(isVideoStudioDisabled(), false);
    assert.equal(isVideoStudioEnabled(), true);
    assert.equal(getKillSwitchReason('video'), null);

    process.env.DISABLE_VIDEO_STUDIO = 'true';
    assert.ok(getKillSwitchReason('video'));
    assert.equal(getKillSwitchReason('chat'), null);

    process.env.GHOST_KILL_SWITCH = 'true';
    assert.ok(getKillSwitchReason('chat'));
  } finally {
    if (prevGlobal === undefined) delete process.env.GHOST_KILL_SWITCH;
    else process.env.GHOST_KILL_SWITCH = prevGlobal;
    if (prevVideo === undefined) delete process.env.DISABLE_VIDEO_STUDIO;
    else process.env.DISABLE_VIDEO_STUDIO = prevVideo;
  }
});

test('isAllowedOrigin and isLocalhostHost validate request host, x-forwarded-host, and APP_URL safely', () => {
  assert.equal(isLocalhostHost('localhost:3000'), true);
  assert.equal(isLocalhostHost('127.0.0.1:3000'), true);
  assert.equal(isLocalhostHost('app.example.com'), false);

  assert.equal(isAllowedOrigin('https://app.example.com', 'app.example.com'), true);
  assert.equal(
    isAllowedOrigin('https://my-app.ai.studio', [
      'my-app.ai.studio, internal-proxy.run.app',
      'internal.run.app',
    ]),
    true
  );
  assert.equal(isAllowedOrigin('http://localhost:3000', '127.0.0.1:3000'), true);
  assert.equal(isAllowedOrigin('https://evil.attacker', 'app.example.com'), false);
  assert.equal(isAllowedOrigin('not-a-url', 'app.example.com'), false);

  const prevAppUrl = process.env.APP_URL;
  process.env.APP_URL = '"https://published.ai.studio,https://ghost.ai"';
  try {
    assert.equal(
      isAllowedOrigin('https://published.ai.studio', 'internal.run.app'),
      true
    );
    assert.equal(
      isAllowedOrigin('https://ghost.ai', 'internal.run.app'),
      true
    );
    assert.equal(
      isAllowedOrigin('https://ghost.ai', 'ghost.ai'),
      true
    );
    assert.equal(
      isAllowedOrigin('https://other-site.example.com', 'internal.run.app'),
      false
    );
    assert.match(buildCspDirectives('ghost.ai'), /wss:\/\/ghost\.ai/);
  } finally {
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
  }
});

test('PWA platform detectors identify in-app WebViews and iOS Safari accurately', () => {
  assert.deepEqual(
    detectInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Instagram 310.0'),
    { isInApp: true, name: 'Instagram' }
  );
  assert.deepEqual(
    detectInAppBrowser('Mozilla/5.0 (Linux; Android 14) BytedanceWebview/1.0 TikTok'),
    { isInApp: true, name: 'TikTok' }
  );
  assert.deepEqual(
    detectInAppBrowser('Mozilla/5.0 (Linux; Android 14) Telegram-Android/10.9'),
    { isInApp: true, name: 'Telegram' }
  );
  assert.deepEqual(
    detectInAppBrowser('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/124.0.0.0 Safari/537.36'),
    { isInApp: false, name: '' }
  );

  const iosSafariUA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
  const iosChromeUA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0.6367.88 Mobile/15E148 Safari/604.1';
  const desktopChromeUA =
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

  assert.equal(detectIsIOSSafari(iosSafariUA), true);
  assert.equal(detectIsIOSSafari(iosChromeUA), false);
  assert.equal(detectIsIOSSafari(desktopChromeUA), false);
});

test('Public launch defaults set conservative quotas and per-minute rate limits', () => {
  assert.deepEqual(PUBLIC_LAUNCH_QUOTA_DEFAULTS, {
    chat: 50,
    image: 10,
    video: 5,
    voice: 10,
    code: 25,
    creator: 20,
  });
  assert.equal(getDailyQuotaLimit('chat'), 50);
  assert.equal(getDailyQuotaLimit('image'), 10);
  assert.equal(getDailyQuotaLimit('video'), 5);
  assert.equal(getDailyQuotaLimit('voice'), 10);
  assert.equal(getDailyQuotaLimit('code'), 25);
  assert.equal(getDailyQuotaLimit('creator'), 20);
  assert.equal(getUserRateLimitPerMin(), 12);
  assert.equal(getIpRateLimitPerMin(), 30);
});

test('incrementFirestoreMonotonicCounter creates, retries conflicts, increments, and blocks at limit', async () => {
  let storedCount = 0;
  let storedUpdateTime = '2026-11-15T10:00:00.000Z';
  let simulateConflictOnce = true;

  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method || 'GET';

    if (method === 'GET') {
      if (storedCount === 0) {
        return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
      }
      return new Response(
        JSON.stringify({
          name: url,
          fields: { count: { integerValue: String(storedCount) } },
          updateTime: storedUpdateTime,
        }),
        { status: 200 }
      );
    }

    if (url.endsWith(':commit')) {
      const parsed = JSON.parse(String(init?.body || '{}')) as {
        writes: Array<{
          update: { fields: { count: { integerValue: string } } };
          currentDocument?: { exists?: boolean; updateTime?: string };
        }>;
      };
      const write = parsed.writes[0];
      if (simulateConflictOnce) {
        simulateConflictOnce = false;
        storedCount = 1;
        return new Response(JSON.stringify({ error: { code: 409, status: 'ABORTED' } }), {
          status: 409,
        });
      }

      if (write.currentDocument?.exists === false) {
        if (storedCount > 0) {
          return new Response(JSON.stringify({ error: { code: 409 } }), { status: 409 });
        }
        storedCount = Number(write.update.fields.count.integerValue);
        return new Response(JSON.stringify({ writeResults: [{}] }), { status: 200 });
      }

      if (write.currentDocument?.updateTime === storedUpdateTime) {
        storedCount = Number(write.update.fields.count.integerValue);
        storedUpdateTime = '2026-11-15T10:00:01.000Z';
        return new Response(JSON.stringify({ writeResults: [{}] }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: { code: 409 } }), { status: 409 });
    }

    return new Response('unexpected', { status: 500 });
  };

  // First call hits simulated 409 race during create, retries, reads count=1, increments to 2
  const first = await incrementFirestoreMonotonicCounter(
    {
      uid: 'uid_test_1',
      collection: 'quotas',
      docId: '2026-11-15_video',
      limit: 2,
      idToken: 'fake-token',
      staticFields: { ownerId: { stringValue: 'uid_test_1' } },
      fetchFn: mockFetch,
    },
    { projectId: 'robotic-enterprise-1kpm1', databaseId: 'ai-studio-db' }
  );
  assert.equal(first.allowed, true);
  assert.equal(first.count, 2);
  assert.equal(first.source, 'firestore');

  // Second call sees storedCount === 2 === limit -> blocks
  const blocked = await incrementFirestoreMonotonicCounter(
    {
      uid: 'uid_test_1',
      collection: 'quotas',
      docId: '2026-11-15_video',
      limit: 2,
      idToken: 'fake-token',
      staticFields: { ownerId: { stringValue: 'uid_test_1' } },
      fetchFn: mockFetch,
    },
    { projectId: 'robotic-enterprise-1kpm1', databaseId: 'ai-studio-db' }
  );
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.count, 2);
});

test('buildCspDirectives uses explicit wss://<host> without blanket ws: or wss:', () => {
  const prodCsp = buildCspDirectives('my-app.ai.studio');
  assert.ok(prodCsp.includes('wss://my-app.ai.studio'));
  assert.equal(/\s(ws:|wss:)\s/.test(prodCsp), false);
  assert.equal(prodCsp.includes('ws://localhost'), false);
  assert.ok(prodCsp.includes('https://accounts.google.com'));
  assert.ok(prodCsp.includes('https://apis.google.com'));
  assert.ok(prodCsp.includes('https://*.firebaseapp.com'));
  assert.ok(prodCsp.includes('https://identitytoolkit.googleapis.com'));
  assert.ok(prodCsp.includes('https://securetoken.googleapis.com'));
  assert.ok(prodCsp.includes('https://firestore.googleapis.com'));
  assert.ok(prodCsp.includes('https://people.googleapis.com'));
  assert.ok(prodCsp.includes('blob: data:'));
  assert.ok(prodCsp.includes('https://fonts.googleapis.com'));
  assert.ok(prodCsp.includes('https://fonts.gstatic.com'));
  assert.ok(prodCsp.includes('https://ai.studio'));

  const localCsp = CSP_DIRECTIVES;
  assert.ok(localCsp.includes('ws://localhost:3000'));
  assert.ok(localCsp.includes('wss://localhost:3000'));
  assert.equal(/\s(ws:|wss:)\s/.test(localCsp), false);
});

test('GlobalQuotaManager enforces global daily circuit-breaker caps and resets next UTC day', () => {
  assert.deepEqual(PUBLIC_LAUNCH_GLOBAL_CAP_DEFAULTS, {
    chat: 1000,
    image: 150,
    video: 40,
    voice: 150,
    code: 400,
    creator: 300,
  });
  assert.equal(getGlobalDailyCap('chat'), 1000);
  assert.equal(getGlobalDailyCap('image'), 150);
  assert.equal(getGlobalDailyCap('video'), 40);
  assert.equal(getGlobalDailyCap('voice'), 150);

  const prevCap = process.env.GLOBAL_DAILY_CHAT_CAP;
  process.env.GLOBAL_DAILY_CHAT_CAP = '2';

  try {
    const manager = new GlobalQuotaManager();
    const day1 = Date.UTC(2026, 10, 15, 14, 0, 0);
    const day2 = Date.UTC(2026, 10, 16, 0, 1, 0);

    const g1 = manager.checkAndConsume('chat', day1);
    assert.equal(g1.allowed, true);
    assert.equal(g1.remaining, 1);

    const g2 = manager.checkAndConsume('chat', day1);
    assert.equal(g2.allowed, true);
    assert.equal(g2.remaining, 0);

    const g3 = manager.checkAndConsume('chat', day1);
    assert.equal(g3.allowed, false);
    assert.equal(g3.remaining, 0);

    const nextDay = manager.checkAndConsume('chat', day2);
    assert.equal(nextDay.allowed, true);
    assert.equal(nextDay.remaining, 1);
  } finally {
    if (prevCap === undefined) delete process.env.GLOBAL_DAILY_CHAT_CAP;
    else process.env.GLOBAL_DAILY_CHAT_CAP = prevCap;
  }
});

test('identifyExpiredCounterDocNames selects stale rateWindows (>10m) and quotas (>7d) only', () => {
  const nowMs = Date.UTC(2026, 10, 15, 12, 0, 0);
  const currentMinute = Math.floor(nowMs / 60_000);

  const expiredRateDocs = identifyExpiredCounterDocNames(
    [
      {
        name: 'projects/p/databases/d/documents/users/u/rateWindows/min_fresh',
        fields: {
          minute: { integerValue: String(currentMinute - 2) },
          expiresAt: { timestampValue: new Date(nowMs + 5 * 60_000).toISOString() },
        },
      },
      {
        name: 'projects/p/databases/d/documents/users/u/rateWindows/min_stale_ts',
        fields: {
          minute: { integerValue: String(currentMinute - 12) },
          expiresAt: { timestampValue: new Date(nowMs - 60_000).toISOString() },
        },
      },
      {
        name: 'projects/p/databases/d/documents/users/u/rateWindows/min_legacy_minute',
        fields: {
          minute: { integerValue: String(Math.floor((nowMs - RATE_WINDOW_TTL_MS) / 60_000) - 5) },
        },
      },
    ],
    'rateWindows',
    nowMs
  );

  assert.deepEqual(expiredRateDocs, [
    'projects/p/databases/d/documents/users/u/rateWindows/min_stale_ts',
    'projects/p/databases/d/documents/users/u/rateWindows/min_legacy_minute',
  ]);

  const expiredQuotaDocs = identifyExpiredCounterDocNames(
    [
      {
        name: 'projects/p/databases/d/documents/users/u/quotas/2026-11-15_chat',
        fields: {
          dateKey: { stringValue: '2026-11-15' },
          expiresAt: { timestampValue: new Date(nowMs + DAILY_QUOTA_TTL_MS).toISOString() },
        },
      },
      {
        name: 'projects/p/databases/d/documents/users/u/quotas/2026-11-01_chat',
        fields: {
          dateKey: { stringValue: '2026-11-01' },
        },
      },
    ],
    'quotas',
    nowMs
  );

  assert.deepEqual(expiredQuotaDocs, [
    'projects/p/databases/d/documents/users/u/quotas/2026-11-01_chat',
  ]);
});

test('diagnoseFirebaseAuthError provides specific actionable diagnostics for launch errors', () => {
  const unauth = diagnoseFirebaseAuthError(
    { code: 'auth/unauthorized-domain', message: 'Firebase: Error (auth/unauthorized-domain).' },
    'my-app.ai.studio',
    'Mozilla/5.0 Chrome/124.0'
  );
  assert.equal(unauth.code, 'auth/unauthorized-domain');
  assert.equal(unauth.title, "This site's address isn't authorized for sign-in yet");
  assert.equal(unauth.showCopyDomain, true);
  assert.equal(unauth.unauthorizedHostname, 'my-app.ai.studio');
  assert.ok(unauth.domainHelpText?.includes('Authorized domains'));

  const popupBlockedInApp = diagnoseFirebaseAuthError(
    { code: 'auth/popup-blocked' },
    'my-app.ai.studio',
    'Mozilla/5.0 (iPhone) Instagram 310.0'
  );
  assert.equal(popupBlockedInApp.suggestExternalBrowser, true);
  assert.equal(popupBlockedInApp.inAppBrowserName, 'Instagram');

  const closed = diagnoseFirebaseAuthError({ code: 'auth/popup-closed-by-user' }, 'my-app.ai.studio');
  assert.equal(closed.code, 'auth/popup-closed-by-user');
  assert.equal(closed.showCopyDomain, false);
  assert.equal(closed.suggestExternalBrowser, false);

  const closedInIframe = diagnoseFirebaseAuthError(
    { code: 'auth/popup-closed-by-user' },
    'my-app.ai.studio',
    'Mozilla/5.0 Chrome/124.0',
    true
  );
  assert.equal(closedInIframe.suggestExternalBrowser, true);
  assert.equal(closedInIframe.isEmbeddedIframe, true);

  const network = diagnoseFirebaseAuthError({ code: 'auth/network-request-failed' }, 'my-app.ai.studio');
  assert.equal(network.code, 'auth/network-request-failed');
});

test('httpsRedirectMiddleware never creates redirect loops behind Cloud Run / AI Studio proxies', async () => {
  const { httpsRedirectMiddleware, securityHeadersMiddleware } = await import('./security.ts');
  const makeMockReq = (headers: Record<string, string>, secure = false) =>
    ({
      secure,
      originalUrl: '/',
      header: (name: string) => headers[name.toLowerCase()],
    }) as unknown as import('express').Request;

  for (const proto of ['http', 'https', 'http, https', 'https, http']) {
    let redirected = false;
    let nextCalled = false;
    const res = {
      redirect: () => {
        redirected = true;
      },
    } as unknown as import('express').Response;

    httpsRedirectMiddleware(
      makeMockReq({
        'x-forwarded-proto': proto,
        'x-forwarded-host': 'ais-dev-example.europe-west2.run.app',
        host: '127.0.0.1:3000',
      }),
      res,
      () => {
        nextCalled = true;
      }
    );

    assert.equal(redirected, false, `must not redirect for x-forwarded-proto=${proto}`);
    assert.equal(nextCalled, true);
  }

  // Multi-hop https proto sets HSTS and uses validated X-Forwarded-Host in CSP
  const setHeaders: Record<string, string> = {};
  let secNextCalled = false;
  securityHeadersMiddleware(
    makeMockReq({
      'x-forwarded-proto': 'https, http',
      'x-forwarded-host': 'ais-dev-example.europe-west2.run.app',
    }),
    {
      setHeader: (k: string, v: string) => {
        setHeaders[k] = v;
      },
    } as unknown as import('express').Response,
    () => {
      secNextCalled = true;
    }
  );
  assert.equal(secNextCalled, true);
  assert.equal(setHeaders['Cross-Origin-Opener-Policy'], 'same-origin-allow-popups');
  assert.ok(setHeaders['Strict-Transport-Security']?.includes('max-age=31536000'));
  assert.ok(
    setHeaders['Content-Security-Policy']?.includes(
      'wss://ais-dev-example.europe-west2.run.app'
    )
  );
});

test('Express HTTP server serves /, /admin/launch, and /icon.svg without redirect loops across proxy headers and APP_URL', async () => {
  const { httpsRedirectMiddleware, securityHeadersMiddleware } = await import('./security.ts');
  const expressMod = await import('express');
  const httpMod = await import('node:http');
  const prevAppUrl = process.env.APP_URL;
  process.env.APP_URL = 'https://example.ai.studio';

  const app = expressMod.default();
  app.set('trust proxy', true);
  app.use(httpsRedirectMiddleware);
  app.use(securityHeadersMiddleware);
  app.get(['/', '/admin/launch', '/icon.svg'], (_req, res) => {
    res.status(200).send('ok');
  });

  const srv = httpMod.createServer(app);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  try {
    const addr = srv.address();
    assert.ok(addr && typeof addr === 'object');
    for (const host of ['example.ai.studio', 'ais-dev-example.europe-west2.run.app']) {
      for (const route of ['/', '/admin/launch', '/icon.svg']) {
        for (const proto of ['https', 'http', 'https, http']) {
          const resp: globalThis.Response = await fetch(
            `http://127.0.0.1:${addr.port}${route}`,
            {
              redirect: 'manual',
              headers: {
                'x-forwarded-host': host,
                'x-forwarded-proto': proto,
              },
            }
          );
          assert.equal(resp.status, 200, `${route} (${host}, proto=${proto}) should return 200`);
          assert.equal(resp.headers.get('location'), null, `${route} must not emit Location header`);
          if (proto.startsWith('https')) {
            assert.ok(
              resp.headers.get('strict-transport-security')?.includes('max-age=31536000'),
              `${route} (${host}, proto=${proto}) must set HSTS`
            );
          }
        }
      }
    }
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
  }
});

test('Guest Mode issues deterministic IP-HMAC tokens rejected by Google-only and owner guards while enforcing lower guest quotas', async () => {
  const {
    issueGuestToken,
    verifyGuestToken,
    verifyApiOrGuestToken,
    requireFirebaseAuth,
    requireAuthOrGuest,
  } = await import('./auth.ts');
  const { isOwnerAuthorized } = await import('./adminLaunch.ts');
  const { DailyQuotaManager, getDailyQuotaLimitForUser } = await import('./quotas.ts');
  const { checkUserAndIpRateLimit } = await import('./security.ts');

  const g1 = await issueGuestToken('203.0.113.10');
  const g2 = await issueGuestToken('203.0.113.10');
  const gOther = await issueGuestToken('203.0.113.99');

  assert.match(g1.uid, /^guest_[a-f0-9]{24}$/);
  assert.equal(g1.uid, g2.uid, 'Same IP derives stable guest UID so token refresh cannot bypass daily quota');
  assert.notEqual(g1.uid, gOther.uid);

  const verified = await verifyGuestToken(g1.token);
  assert.equal(verified.isGuest, true);
  assert.equal(verified.uid, g1.uid);
  assert.equal(verified.emailVerified, false);
  assert.equal(verified.signInProvider, 'guest');

  const viaCombined = await verifyApiOrGuestToken(g1.token);
  assert.equal(viaCombined.isGuest, true);
  assert.equal(viaCombined.uid, g1.uid);

  const ownerRes = isOwnerAuthorized(verified, 'owner@example.com');
  assert.equal(ownerRes.allowed, false);

  let strictStatus = 200;
  let strictNext = false;
  await requireFirebaseAuth(
    {
      header: (name: string) => (name.toLowerCase() === 'authorization' ? `Bearer ${g1.token}` : undefined),
    } as unknown as import('express').Request,
    {
      status: (code: number) => {
        strictStatus = code;
        return { json: () => undefined };
      },
    } as unknown as import('express').Response,
    () => {
      strictNext = true;
    }
  );
  assert.equal(strictStatus, 401);
  assert.equal(strictNext, false);

  const guestReq = {
    header: (name: string) => (name.toLowerCase() === 'authorization' ? `Bearer ${g1.token}` : undefined),
  } as unknown as import('express').Request;
  let guestNext = false;
  await requireAuthOrGuest(
    guestReq,
    {
      status: () => ({ json: () => undefined }),
    } as unknown as import('express').Response,
    () => {
      guestNext = true;
    }
  );
  assert.equal(guestNext, true);
  assert.equal(guestReq.ghostUser?.isGuest, true);
  assert.equal(guestReq.rawFirebaseToken, undefined);

  assert.equal(getDailyQuotaLimitForUser('chat', true), 15);
  assert.equal(getDailyQuotaLimitForUser('video', true), 0);
  const qm = new DailyQuotaManager();
  for (let i = 0; i < 15; i++) {
    assert.equal(qm.checkAndConsume(g1.uid, 'chat', Date.now(), true).allowed, true);
  }
  assert.equal(qm.checkAndConsume(g1.uid, 'chat', Date.now(), true).allowed, false);
  assert.equal(qm.checkAndConsume(g1.uid, 'video', Date.now(), true).allowed, false);

  const prevDisableFs = process.env.DISABLE_GCP_METADATA;
  process.env.DISABLE_GCP_METADATA = 'true';
  try {
    const rlBaseNow = Date.now() + 900_000;
    for (let i = 0; i < 8; i++) {
      const r = await checkUserAndIpRateLimit({
        uid: g1.uid,
        ip: '198.51.100.42',
        nowMs: rlBaseNow + i * 100,
        isGuest: true,
      });
      assert.equal(r.allowed, true);
      assert.equal(r.limit, 8);
    }
    const blocked = await checkUserAndIpRateLimit({
      uid: g1.uid,
      ip: '198.51.100.42',
      nowMs: rlBaseNow + 900,
      isGuest: true,
    });
    assert.equal(blocked.allowed, false);
  } finally {
    if (prevDisableFs === undefined) delete process.env.DISABLE_GCP_METADATA;
    else process.env.DISABLE_GCP_METADATA = prevDisableFs;
  }

  const prevGuestEnabled = process.env.GUEST_MODE_ENABLED;
  process.env.GUEST_MODE_ENABLED = 'false';
  try {
    await assert.rejects(() => issueGuestToken('203.0.113.10'), /disabled/);
    await assert.rejects(() => verifyGuestToken(g1.token), /disabled/);
  } finally {
    if (prevGuestEnabled === undefined) delete process.env.GUEST_MODE_ENABLED;
    else process.env.GUEST_MODE_ENABLED = prevGuestEnabled;
  }
});

test('buildAndroidAssetLinksPayload validates package name and SHA-256 fingerprints cleanly', async () => {
  const { buildAndroidAssetLinksPayload } = await import('./security.ts');
  assert.deepEqual(buildAndroidAssetLinksPayload('com.ghostai.assistant', ''), []);
  assert.deepEqual(
    buildAndroidAssetLinksPayload('com.ghostai.assistant', 'invalid-fingerprint'),
    []
  );

  const sampleSha256 =
    '11:22:33:44:55:66:77:88:99:aa:bb:cc:dd:ee:ff:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00';
  const payload = buildAndroidAssetLinksPayload(
    'com.ghostai.assistant',
    `${sampleSha256}, bad-entry, ${sampleSha256}`
  );
  assert.equal(payload.length, 1);
  assert.equal(payload[0]?.target.package_name, 'com.ghostai.assistant');
  assert.deepEqual(payload[0]?.target.sha256_cert_fingerprints, [sampleSha256.toUpperCase()]);
});




