import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import {
  createRemoteJWKSet,
  jwtVerify,
  SignJWT,
  type JWTPayload,
  type JWTVerifyGetKey,
} from 'jose';
import { resolveValidFirebaseProjectId } from './firestoreStore.ts';

export interface VerifiedGhostUser {
  uid: string;
  email?: string;
  emailVerified?: boolean;
  signInProvider?: string;
  isGuest?: boolean;
}

declare global {
  namespace Express {
    interface Request {
      ghostUser?: VerifiedGhostUser;
      rawFirebaseToken?: string;
    }
  }
}

function loadFirebaseProjectId(): string {
  let fileProjectId = '';
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: string };
    if (parsed.projectId) fileProjectId = parsed.projectId;
  } catch {
    // Fallback handled below
  }
  return resolveValidFirebaseProjectId(process.env.FIREBASE_PROJECT_ID, fileProjectId);
}

export const FIREBASE_PROJECT_ID = loadFirebaseProjectId();

const GOOGLE_JWKS_URL = new URL(
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'
);
const remoteJwks = createRemoteJWKSet(GOOGLE_JWKS_URL);

const FALLBACK_RUNTIME_GUEST_SECRET = crypto.randomBytes(32);
const GUEST_JWT_ISSUER = 'ghost-ai-guest';
const GUEST_JWT_AUDIENCE = 'ghost-ai-api';
const GUEST_UID_REGEX = /^guest_[a-f0-9]{24}$/;

export function isGuestModeEnabled(): boolean {
  return process.env.GUEST_MODE_ENABLED !== 'false';
}

function getGuestSigningKey(): Uint8Array {
  const configuredSecret =
    process.env.GUEST_TOKEN_SECRET?.trim() || process.env.GEMINI_API_KEY?.trim();
  if (configuredSecret) {
    return crypto
      .createHmac('sha256', 'ghost-ai-guest-signing-v1')
      .update(configuredSecret)
      .digest();
  }
  return FALLBACK_RUNTIME_GUEST_SECRET;
}

export function deriveGuestUid(clientIp: string): string {
  const normalizedIp = (clientIp || 'local').trim().toLowerCase() || 'local';
  const digest = crypto
    .createHmac('sha256', getGuestSigningKey())
    .update(`ip:${normalizedIp}`)
    .digest('hex')
    .slice(0, 24);
  return `guest_${digest}`;
}

export async function issueGuestToken(clientIp: string): Promise<{
  token: string;
  uid: string;
  expiresAtIso: string;
}> {
  if (!isGuestModeEnabled()) {
    throw new Error('Guest mode is disabled by the administrator.');
  }
  const uid = deriveGuestUid(clientIp);
  const ttlSeconds = 12 * 60 * 60;
  const expiresAtIso = new Date(Date.now() + ttlSeconds * 1000).toISOString();
  const token = await new SignJWT({ role: 'guest' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(GUEST_JWT_ISSUER)
    .setAudience(GUEST_JWT_AUDIENCE)
    .setSubject(uid)
    .setIssuedAt()
    .setExpirationTime(`${ttlSeconds}s`)
    .sign(getGuestSigningKey());

  return { token, uid, expiresAtIso };
}

export async function verifyGuestToken(token: string): Promise<VerifiedGhostUser> {
  if (!isGuestModeEnabled()) {
    throw new Error('Guest mode is disabled by the administrator.');
  }
  if (!token || typeof token !== 'string' || token.length > 2048) {
    throw new Error('Invalid guest session token.');
  }

  const { payload } = await jwtVerify(token, getGuestSigningKey(), {
    issuer: GUEST_JWT_ISSUER,
    audience: GUEST_JWT_AUDIENCE,
    algorithms: ['HS256'],
  });

  const sub = payload.sub;
  if (typeof sub !== 'string' || !GUEST_UID_REGEX.test(sub)) {
    throw new Error('Invalid guest token subject.');
  }

  return {
    uid: sub,
    emailVerified: false,
    signInProvider: 'guest',
    isGuest: true,
  };
}

export async function verifyFirebaseTokenWithKeySet(
  token: string,
  projectId: string,
  keySet: JWTVerifyGetKey = remoteJwks
): Promise<VerifiedGhostUser> {
  if (!token || typeof token !== 'string' || token.length > 8192) {
    throw new Error('Invalid authentication token.');
  }
  if (!projectId) {
    throw new Error('Firebase project configuration is missing on the server.');
  }

  const { payload } = await jwtVerify(token, keySet, {
    issuer: `https://securetoken.google.com/${projectId}`,
    audience: projectId,
  });

  const sub = payload.sub;
  if (typeof sub !== 'string' || !/^[a-zA-Z0-9_\-]{1,128}$/.test(sub)) {
    throw new Error('Token subject is invalid.');
  }

  const firebaseClaim = (payload as JWTPayload & {
    firebase?: { sign_in_provider?: string };
    email?: string;
    email_verified?: boolean;
  }).firebase;

  const signInProvider = firebaseClaim?.sign_in_provider;
  if (process.env.ALLOW_NON_GOOGLE_FIREBASE_AUTH !== 'true' && signInProvider !== 'google.com') {
    throw new Error('Sign in with Google is required.');
  }

  return {
    uid: sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    emailVerified: payload.email_verified === true,
    signInProvider,
    isGuest: false,
  };
}

export async function verifyFirebaseIdToken(token: string): Promise<VerifiedGhostUser> {
  return verifyFirebaseTokenWithKeySet(token, FIREBASE_PROJECT_ID, remoteJwks);
}

export async function verifyApiOrGuestToken(token: string): Promise<VerifiedGhostUser> {
  try {
    return await verifyFirebaseIdToken(token);
  } catch (firebaseErr) {
    if (isGuestModeEnabled()) {
      try {
        return await verifyGuestToken(token);
      } catch {
        // Fall through to auth error
      }
    }
    throw firebaseErr;
  }
}

export function extractBearerToken(authHeader?: string): string | null {
  if (!authHeader || typeof authHeader !== 'string') return null;
  const parts = authHeader.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer') return null;
  return parts[1] || null;
}

export async function requireFirebaseAuth(req: Request, res: Response, next: NextFunction) {
  const token = extractBearerToken(req.header('authorization'));
  if (!token) {
    res.status(401).json({
      error: 'Sign in with Google to use @GHOST AI.',
      authRequired: true,
    });
    return;
  }

  try {
    const verified = await verifyFirebaseIdToken(token);
    req.ghostUser = verified;
    req.rawFirebaseToken = token;
    next();
  } catch {
    res.status(401).json({
      error: 'Your session expired or is invalid. Please sign in with Google again.',
      authRequired: true,
    });
  }
}

export async function requireAuthOrGuest(req: Request, res: Response, next: NextFunction) {
  const token = extractBearerToken(req.header('authorization'));
  if (!token) {
    res.status(401).json({
      error: 'Start Guest Mode or sign in with Google to use @GHOST AI.',
      authRequired: true,
    });
    return;
  }

  try {
    const verified = await verifyApiOrGuestToken(token);
    req.ghostUser = verified;
    // Never pass a server-minted guest JWT to Firestore REST as a Firebase ID token
    req.rawFirebaseToken = verified.isGuest ? undefined : token;
    next();
  } catch {
    res.status(401).json({
      error: 'Your session expired or is invalid. Refresh Guest Mode or sign in again.',
      authRequired: true,
    });
  }
}
