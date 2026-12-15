import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCspDirectives,
  extractAppUrlHost,
  extractValidHostCandidate,
  isAllowedOrigin,
  isValidHostnameWithOptionalPort,
  resolveSafeRequestHost,
} from './security.ts';
import {
  checkFirebaseAuthorizedDomains,
  checkFirestoreTtlPolicies,
  evaluateAppUrlCheck,
  isOwnerAuthorized,
  parseOwnerEmails,
} from './adminLaunch.ts';
import {
  incrementFirestoreMonotonicCounter,
  probeAdminFirestoreAccess,
  resetFirestoreTokenCachesForTests,
  resolveValidFirebaseProjectId,
} from './firestoreStore.ts';
import { formatLaunchReadinessPlainText } from '../src/utils/launchReport.ts';

test('Strict host header validation rejects malformed and malicious Host / X-Forwarded-Host values', () => {
  assert.equal(isValidHostnameWithOptionalPort('my-app.ai.studio'), true);
  assert.equal(isValidHostnameWithOptionalPort('localhost:3000'), true);
  assert.equal(isValidHostnameWithOptionalPort('127.0.0.1:8080'), true);

  const maliciousHosts = [
    '',
    ' ',
    'evil.com/path',
    'evil.com; wss://attacker.com',
    'evil.com https://attacker.com',
    'user@evil.com',
    '*.ai.studio',
    '-leading-hyphen.com',
    'trailing-hyphen-.com',
    '.leading-dot.com',
    'trailing-dot.com.',
    'double..dot.com',
    'localhost:0',
    'localhost:99999',
    'localhost:abc',
    "evil.com'\r\nX-Injected: 1",
    'https://evil.com',
    'a'.repeat(254) + '.com',
  ];

  for (const bad of maliciousHosts) {
    assert.equal(isValidHostnameWithOptionalPort(bad), false, `Expected invalid host: ${bad}`);
    assert.equal(extractValidHostCandidate(bad), null);
  }

  // Malicious header ignored in favor of valid fallback host or APP_URL
  assert.equal(
    extractValidHostCandidate(['evil.com; wss://bad', 'clean.ai.studio']),
    'clean.ai.studio'
  );

  const prevAppUrl = process.env.APP_URL;
  try {
    process.env.APP_URL = 'https://fallback.ai.studio';
    assert.equal(extractAppUrlHost(), 'fallback.ai.studio');
    assert.equal(
      resolveSafeRequestHost(['evil.com/hack', 'bad host;foo']),
      'fallback.ai.studio'
    );

    const cspWithBadHostAndAppUrl = buildCspDirectives('evil.com; wss://attacker');
    assert.ok(cspWithBadHostAndAppUrl.includes('wss://fallback.ai.studio'));
    assert.equal(cspWithBadHostAndAppUrl.includes('evil.com'), false);
    assert.equal(cspWithBadHostAndAppUrl.includes('attacker'), false);

    // Malicious Host does not authorize evil Origin
    assert.equal(
      isAllowedOrigin('https://evil.com', ['evil.com/path', 'evil.com;foo']),
      false
    );

    // Without APP_URL, invalid Host falls back strictly to 'self' (no dynamic wss://)
    delete process.env.APP_URL;
    assert.equal(resolveSafeRequestHost('evil.com; wss://attacker'), null);
    const cspSelfOnly = buildCspDirectives('evil.com; wss://attacker');
    assert.ok(cspSelfOnly.includes("connect-src 'self' https://identitytoolkit.googleapis.com"));
    assert.equal(cspSelfOnly.includes('wss://evil.com'), false);
    assert.equal(cspSelfOnly.includes('attacker'), false);
  } finally {
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
  }
});

test('Owner authorization denies everyone when OWNER_EMAILS is unset and requires verified matching email', () => {
  assert.deepEqual(parseOwnerEmails(undefined), []);
  assert.deepEqual(parseOwnerEmails('  , , '), []);
  assert.deepEqual(parseOwnerEmails('Alice@Example.com, bob@example.com, alice@example.com'), [
    'alice@example.com',
    'bob@example.com',
  ]);

  // OWNER_EMAILS unset -> deny everyone
  const unsetRes = isOwnerAuthorized(
    { uid: 'u1', email: 'alice@example.com', emailVerified: true },
    undefined
  );
  assert.equal(unsetRes.allowed, false);
  assert.equal(unsetRes.ownerConfigured, false);

  // Unverified email -> denied
  const unverifiedRes = isOwnerAuthorized(
    { uid: 'u1', email: 'alice@example.com', emailVerified: false },
    'alice@example.com'
  );
  assert.equal(unverifiedRes.allowed, false);
  assert.equal(unverifiedRes.ownerConfigured, true);

  // Non-owner email -> denied
  const nonOwnerRes = isOwnerAuthorized(
    { uid: 'u2', email: 'stranger@example.com', emailVerified: true },
    'alice@example.com, bob@example.com'
  );
  assert.equal(nonOwnerRes.allowed, false);
  assert.equal(nonOwnerRes.ownerConfigured, true);

  // Matching verified owner -> allowed (case-insensitive, even if accidentally wrapped in quotes)
  const ownerRes = isOwnerAuthorized(
    { uid: 'u1', email: 'Alice@Example.com', emailVerified: true },
    'bob@example.com, alice@example.com'
  );
  assert.equal(ownerRes.allowed, true);
  assert.equal(ownerRes.ownerConfigured, true);

  const quotedOwnerRes = isOwnerAuthorized(
    { uid: 'u1', email: 'owner@example.com', emailVerified: true },
    '"owner@example.com"'
  );
  assert.equal(quotedOwnerRes.allowed, true);
  assert.deepEqual(
    parseOwnerEmails('alice@example.com; bob@example.com\ncarol@example.com'),
    ['alice@example.com', 'bob@example.com', 'carol@example.com']
  );
  assert.equal(extractAppUrlHost('"https://my-app.ai.studio"'), 'my-app.ai.studio');
});

test('firestoreStore tries metadata ADC first and cleanly falls back to user token on missing or 403 ADC', async () => {
  resetFirestoreTokenCachesForTests();

  const seenTokens: string[] = [];
  const mockFetchAdcSuccess: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('/computeMetadata/v1/instance/service-accounts/default/token')) {
      return new Response(JSON.stringify({ access_token: 'adc-token-1', expires_in: 300 }), {
        status: 200,
      });
    }
    const auth = (init?.headers as Record<string, string>)?.Authorization || '';
    seenTokens.push(auth);
    if (url.endsWith(':commit')) {
      return new Response(JSON.stringify({ writeResults: [{}] }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
  };

  const adcRes = await incrementFirestoreMonotonicCounter(
    {
      uid: 'u1',
      collection: 'quotas',
      docId: '2026-11-15_chat',
      limit: 50,
      idToken: 'user-id-token',
      staticFields: { ownerId: { stringValue: 'u1' } },
      fetchFn: mockFetchAdcSuccess,
    },
    { projectId: 'robotic-enterprise-1kpm1', databaseId: 'db1' }
  );
  assert.equal(adcRes.allowed, true);
  assert.equal(adcRes.count, 1);
  assert.equal(seenTokens[0], 'Bearer adc-token-1');

  // When ADC returns 403 from Firestore, user-scoped counter cleanly falls back to user idToken
  const seenFallbackTokens: string[] = [];
  const mockFetchAdc403: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('/computeMetadata/v1/instance/service-accounts/default/token')) {
      return new Response(JSON.stringify({ access_token: 'adc-sandbox-token', expires_in: 300 }), {
        status: 200,
      });
    }
    const auth = (init?.headers as Record<string, string>)?.Authorization || '';
    seenFallbackTokens.push(auth);
    if (auth === 'Bearer adc-sandbox-token') {
      return new Response(JSON.stringify({ error: { code: 403, status: 'PERMISSION_DENIED' } }), {
        status: 403,
      });
    }
    if (url.endsWith(':commit')) {
      return new Response(JSON.stringify({ writeResults: [{}] }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
  };

  const fallbackRes = await incrementFirestoreMonotonicCounter(
    {
      uid: 'u1',
      collection: 'rateWindows',
      docId: 'min_12345',
      limit: 12,
      idToken: 'verified-user-token',
      staticFields: { ownerId: { stringValue: 'u1' } },
      fetchFn: mockFetchAdc403,
    },
    { projectId: 'robotic-enterprise-1kpm1', databaseId: 'db1' }
  );
  assert.equal(fallbackRes.allowed, true);
  assert.equal(fallbackRes.count, 1);
  assert.equal(seenFallbackTokens.includes('Bearer adc-sandbox-token'), true);
  assert.equal(seenFallbackTokens.includes('Bearer verified-user-token'), true);

  // Probe reports writable=false & httpStatus=403 cleanly when ADC is forbidden
  const probeDenied = await probeAdminFirestoreAccess(mockFetchAdc403, {
    projectId: 'robotic-enterprise-1kpm1',
    databaseId: 'db1',
  });
  assert.equal(probeDenied.writable, false);
  assert.equal(probeDenied.source, 'adc');
  assert.equal(probeDenied.httpStatus, 403);
});

test('Launch readiness evaluators detect Authorized Domains, TTL states, APP_URL, and format clean plain-text report', async () => {
  const prevDisableMeta = process.env.DISABLE_GCP_METADATA;
  delete process.env.DISABLE_GCP_METADATA;

  try {
    const authOkFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('/computeMetadata/v1/')) {
        return new Response(JSON.stringify({ access_token: 'adm-tok', expires_in: 300 }), {
          status: 200,
        });
      }
      if (url.includes('identitytoolkit.googleapis.com')) {
        return new Response(
          JSON.stringify({ authorizedDomains: ['localhost', 'my-app.ai.studio'] }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    };

    const okDomain = await checkFirebaseAuthorizedDomains({
      projectId: 'robotic-enterprise-1kpm1',
      currentHostname: 'my-app.ai.studio',
      fetchFn: authOkFetch,
    });
    assert.equal(okDomain.status, 'ok');

    const missingDomain = await checkFirebaseAuthorizedDomains({
      projectId: 'robotic-enterprise-1kpm1',
      currentHostname: 'unpublished.ai.studio',
      fetchFn: authOkFetch,
    });
    assert.equal(missingDomain.status, 'failed');
    assert.equal(missingDomain.copyValue, 'unpublished.ai.studio');

    const ttlFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('/computeMetadata/v1/')) {
        return new Response(JSON.stringify({ access_token: 'adm-tok', expires_in: 300 }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ ttlConfig: { state: 'ACTIVE' } }), { status: 200 });
    };

    const ttlOk = await checkFirestoreTtlPolicies({
      projectId: 'robotic-enterprise-1kpm1',
      databaseId: 'db1',
      fetchFn: ttlFetch,
    });
    assert.equal(ttlOk.status, 'ok');

    assert.equal(
      evaluateAppUrlCheck('my-app.ai.studio', 'https://my-app.ai.studio').status,
      'ok'
    );
    assert.equal(evaluateAppUrlCheck('my-app.ai.studio', 'MY_APP_URL').status, 'warning');
    assert.equal(evaluateAppUrlCheck('my-app.ai.studio', 'not-a-url').status, 'failed');

    const textReport = formatLaunchReadinessPlainText(
      {
        checkedAtIso: '2026-11-15T12:00:00.000Z',
        projectId: 'robotic-enterprise-1kpm1',
        databaseId: 'db1',
        currentHost: 'my-app.ai.studio',
        runtimeServiceAccountEmail: 'sa@project.iam.gserviceaccount.com',
        adminAccessVerified: false,
        strictRulesSafeToDeploy: false,
        checks: [okDomain, ttlOk],
        manualChecklist: [
          {
            id: 'oauth-production',
            title: 'Set OAuth Consent Screen to In production',
            description: 'Publish OAuth consent',
          },
        ],
        effectiveSettings: {
          hasGeminiKey: true,
          videoDisabled: true,
          videoEnabled: false,
          killSwitches: { global: false, image: false, video: true, voice: false },
          rateLimits: { userPerMin: 12, ipPerMin: 30 },
          dailyQuotas: { chat: 50, image: 10, video: 5, voice: 10, code: 25, creator: 20 },
          globalDailyCaps: {
            chat: 1000,
            image: 150,
            video: 40,
            voice: 150,
            code: 400,
            creator: 300,
          },
          storeModes: {
            userQuota: 'firestore-user-token',
            rateLimit: 'firestore-user-token',
            globalCap: 'memory-fallback',
          },
        },
      },
      { 'oauth-production': true }
    );
    assert.ok(textReport.includes('[OK] Current Hostname & Firebase Authorized Domains'));
    assert.ok(textReport.includes('[x] Set OAuth Consent Screen to In production'));
    assert.ok(textReport.includes('Video Studio Disabled by Default: YES'));
  } finally {
    if (prevDisableMeta !== undefined) process.env.DISABLE_GCP_METADATA = prevDisableMeta;
  }
});

test('resolveValidFirebaseProjectId ignores placeholder/boolean env values and falls back to firebase-applet-config.json', () => {
  const fallback = 'robotic-enterprise-1kpm1';
  assert.equal(resolveValidFirebaseProjectId(undefined, fallback), fallback);
  assert.equal(resolveValidFirebaseProjectId('', fallback), fallback);
  assert.equal(resolveValidFirebaseProjectId('""', fallback), fallback);
  assert.equal(resolveValidFirebaseProjectId('true', fallback), fallback);
  assert.equal(resolveValidFirebaseProjectId('false', fallback), fallback);
  assert.equal(resolveValidFirebaseProjectId('null', fallback), fallback);
  assert.equal(resolveValidFirebaseProjectId('none', fallback), fallback);
  assert.equal(resolveValidFirebaseProjectId('MY_PROJECT', fallback), fallback);
  assert.equal(resolveValidFirebaseProjectId('custom-project-123', fallback), 'custom-project-123');
  assert.equal(resolveValidFirebaseProjectId(' "custom-project-123" ', fallback), 'custom-project-123');
});
