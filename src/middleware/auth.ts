import type { NextFunction, Request, Response } from 'express';
import { adminAuth } from '../lib/firebase-admin.ts';
import { extractBearerToken, verifyFirebaseIdToken } from '../../server/auth.ts';

export async function requireSqlAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const token = extractBearerToken(req.header('authorization'));
  if (!token) {
    res.status(401).json({ error: 'Authentication required for persistent storage.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.ghostUser = {
      uid: decoded.uid,
      email: typeof decoded.email === 'string' ? decoded.email : undefined,
      emailVerified: Boolean(decoded.email_verified),
      signInProvider:
        typeof decoded.firebase?.sign_in_provider === 'string'
          ? decoded.firebase.sign_in_provider
          : undefined,
      isGuest: false,
    };
    req.rawFirebaseToken = token;
    next();
  } catch {
    // Fallback to JWKS verifier in local/sandbox environments if Firebase Admin lacks ADC
    try {
      const verified = await verifyFirebaseIdToken(token);
      req.ghostUser = verified;
      req.rawFirebaseToken = token;
      next();
    } catch {
      res.status(401).json({ error: 'Invalid or expired authentication token.' });
    }
  }
}
