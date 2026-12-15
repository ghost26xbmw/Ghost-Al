import { useCallback, useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

import {
  detectInAppBrowser,
  detectIsIOSSafari,
  detectIsStandalone,
  type InstallStatus,
} from '../utils/pwaDetect';

export { detectInAppBrowser, detectIsIOSSafari, detectIsStandalone, type InstallStatus };

export async function clearAllServiceWorkerCaches(): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      reg?.active?.postMessage({ type: 'CLEAR_CACHES' });
      navigator.serviceWorker.controller?.postMessage({ type: 'CLEAR_CACHES' });
    }
    if (typeof caches !== 'undefined') {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch {
    // Ignore cache cleanup errors
  }
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(() => detectIsStandalone());
  const [isIOS, setIsIOS] = useState(false);
  const [isIOSSafari, setIsIOSSafari] = useState(false);
  const [inAppInfo, setInAppInfo] = useState<{ isInApp: boolean; name: string }>({
    isInApp: false,
    name: '',
  });
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const ua = window.navigator.userAgent || '';
    setIsInstalled(detectIsStandalone());
    setIsIOS(/iPhone|iPad|iPod/i.test(ua));
    setIsIOSSafari(detectIsIOSSafari(ua));
    setInAppInfo(detectInAppBrowser(ua));

    const mediaQuery = window.matchMedia?.('(display-mode: standalone)');
    const onDisplayChange = (e: MediaQueryListEvent) => {
      if (e.matches) setIsInstalled(true);
    };
    mediaQuery?.addEventListener?.('change', onDisplayChange);

    const onBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.addEventListener('appinstalled', onAppInstalled);

    // Register Service Worker & wire update flow
    let refreshing = false;
    const onControllerChange = () => {
      if (!refreshing) {
        refreshing = true;
        window.location.reload();
      }
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);

      navigator.serviceWorker
        .register('/sw.js', { scope: '/' })
        .then((reg) => {
          if (reg.waiting && navigator.serviceWorker.controller) {
            setWaitingWorker(reg.waiting);
            setUpdateAvailable(true);
          }

          reg.addEventListener('updatefound', () => {
            const newWorker = reg.installing;
            if (!newWorker) return;
            newWorker.addEventListener('statechange', () => {
              if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                setWaitingWorker(newWorker);
                setUpdateAvailable(true);
              }
            });
          });
        })
        .catch(() => {
          // Service worker registration skipped if blocked in restricted iframe
        });
    }

    return () => {
      mediaQuery?.removeEventListener?.('change', onDisplayChange);
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
      window.removeEventListener('appinstalled', onAppInstalled);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      }
    };
  }, []);

  const install = useCallback(async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    if (!deferredPrompt) return 'unavailable';
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return 'accepted';
    }
    return 'dismissed';
  }, [deferredPrompt]);

  const applyUpdate = useCallback(() => {
    if (waitingWorker) {
      waitingWorker.postMessage({ type: 'SKIP_WAITING' });
    } else {
      window.location.reload();
    }
  }, [waitingWorker]);

  let installStatus: InstallStatus = 'unsupported';
  if (isInstalled) {
    installStatus = 'installed';
  } else if (inAppInfo.isInApp) {
    installStatus = 'in-app';
  } else if (deferredPrompt) {
    installStatus = 'installable';
  } else if (isIOS || isIOSSafari) {
    installStatus = 'ios';
  }

  return {
    isInstalled,
    isInstallable: Boolean(deferredPrompt),
    isIOS,
    isIOSSafari,
    isInAppBrowser: inAppInfo.isInApp,
    inAppBrowserName: inAppInfo.name,
    installStatus,
    install,
    updateAvailable,
    applyUpdate,
  };
}
