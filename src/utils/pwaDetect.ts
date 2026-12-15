export type InstallStatus = 'installed' | 'installable' | 'ios' | 'in-app' | 'unsupported';

export function detectInAppBrowser(userAgent: string): { isInApp: boolean; name: string } {
  const ua = userAgent || '';
  if (/Instagram/i.test(ua)) return { isInApp: true, name: 'Instagram' };
  if (/FBAN|FBAV|FB_IAB/i.test(ua)) return { isInApp: true, name: 'Facebook' };
  if (/BytedanceWebview|TikTok|musical_ly/i.test(ua)) return { isInApp: true, name: 'TikTok' };
  if (/Telegram/i.test(ua)) return { isInApp: true, name: 'Telegram' };
  if (/Snapchat/i.test(ua)) return { isInApp: true, name: 'Snapchat' };
  if (/Line\//i.test(ua)) return { isInApp: true, name: 'LINE' };
  if (/MicroMessenger/i.test(ua)) return { isInApp: true, name: 'WeChat' };
  return { isInApp: false, name: '' };
}

export function detectIsIOSSafari(userAgent: string): boolean {
  const ua = userAgent || '';
  const isIOSDevice = /iPhone|iPad|iPod/i.test(ua);
  const isWebKit = /WebKit/i.test(ua);
  const isNotCriOS = !/CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
  return isIOSDevice && isWebKit && isNotCriOS;
}

export function detectIsStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const mq = window.matchMedia?.('(display-mode: standalone)')?.matches;
  const navStandalone = (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  return Boolean(mq || navStandalone);
}
