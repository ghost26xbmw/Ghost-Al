import { detectInAppBrowser } from './pwaDetect';

export interface AuthErrorDiagnosis {
  code: string;
  title: string;
  message: string;
  showCopyDomain: boolean;
  unauthorizedHostname?: string;
  domainHelpText?: string;
  suggestExternalBrowser: boolean;
  inAppBrowserName: string;
  isEmbeddedIframe?: boolean;
}

function extractFirebaseErrorCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string') {
    return (err as { code: string }).code;
  }
  const msg = err instanceof Error ? err.message : String(err || '');
  const match = msg.match(/\bauth\/[a-z0-9-]+\b/i);
  return match ? match[0].toLowerCase() : 'auth/unknown';
}

export function diagnoseFirebaseAuthError(
  err: unknown,
  hostname: string,
  userAgent = '',
  isEmbeddedIframe = false
): AuthErrorDiagnosis {
  const code = extractFirebaseErrorCode(err);
  const inApp = detectInAppBrowser(userAgent);
  const safeHost = hostname || 'unknown-host';

  if (code === 'auth/unauthorized-domain') {
    return {
      code,
      title: "This site's address isn't authorized for sign-in yet",
      message: `Google Sign-In is blocked on "${safeHost}" until it is allowlisted in Firebase.`,
      showCopyDomain: true,
      unauthorizedHostname: safeHost,
      domainHelpText:
        'Owner: add this hostname under Firebase Console > Authentication > Settings > Authorized domains.',
      suggestExternalBrowser: false,
      inAppBrowserName: inApp.name,
      isEmbeddedIframe,
    };
  }

  if (code === 'auth/popup-blocked') {
    return {
      code,
      title: 'Sign-in popup was blocked',
      message: inApp.isInApp
        ? `Popups are blocked inside ${inApp.name}. Open this page in Safari or Chrome to sign in with Google.`
        : isEmbeddedIframe
          ? 'Your browser blocked the Google Sign-In popup inside the embedded preview. Open @GHOST AI in a new browser tab and sign in there.'
          : 'Your browser blocked the Google Sign-In popup. Allow popups for this site and tap Sign in again.',
      showCopyDomain: false,
      suggestExternalBrowser: inApp.isInApp || isEmbeddedIframe,
      inAppBrowserName: inApp.name,
      isEmbeddedIframe,
    };
  }

  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return {
      code,
      title: isEmbeddedIframe ? 'Sign-in popup closed inside preview' : 'Sign-in cancelled',
      message: isEmbeddedIframe
        ? 'Embedded preview frames often block or close Google Sign-In popups automatically. Open @GHOST AI in a new tab and sign in there.'
        : 'The Google Sign-In window closed before completing. Ensure popups and third-party cookies are allowed (or use a normal Chrome/Safari window instead of Incognito) and tap Sign in with Google again.',
      showCopyDomain: false,
      suggestExternalBrowser: isEmbeddedIframe,
      inAppBrowserName: inApp.name,
      isEmbeddedIframe,
    };
  }

  if (code === 'auth/network-request-failed') {
    return {
      code,
      title: 'Network error during sign-in',
      message: 'Could not reach Google authentication servers. Check your internet connection and retry.',
      showCopyDomain: false,
      suggestExternalBrowser: false,
      inAppBrowserName: inApp.name,
    };
  }

  const rawMsg = err instanceof Error ? err.message : '';
  return {
    code,
    title: 'Google sign-in could not complete',
    message: inApp.isInApp
      ? `Signing in inside ${inApp.name}'s built-in browser often fails. Open in Safari or Chrome and try again.`
      : rawMsg || 'Please check popup and cookie permissions and try signing in again.',
    showCopyDomain: false,
    suggestExternalBrowser: inApp.isInApp,
    inAppBrowserName: inApp.name,
  };
}
