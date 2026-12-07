// System pop-ups (Web Push) on this device: register the service worker, ask permission, hand the subscription to the server.
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/api/client';

export type PushState = 'unsupported' | 'needs-install' | 'blocked' | 'off' | 'on' | 'unavailable';

const supported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
/** iPhone / iPad only allow web pop-ups for a site added to the Home Screen. */
const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;

export function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js').catch(() => undefined);
}

const toKey = (b64url: string) => {
  const s = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

async function currentSubscription() {
  const reg = await navigator.serviceWorker.getRegistration('/');
  return reg ? reg.pushManager.getSubscription() : null;
}

export function usePush() {
  const [state, setState] = useState<PushState>('off');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (isIos() && !isStandalone()) return setState('needs-install');
    if (!supported()) return setState('unsupported');
    if (Notification.permission === 'denied') return setState('blocked');
    const { publicKey } = await api.get<{ publicKey: string | null }>('/notifications/push/key').catch(() => ({ publicKey: null }));
    if (!publicKey) return setState('unavailable');
    const sub = await currentSubscription().catch(() => null);
    if (sub && Notification.permission === 'granted') {
      // keep the server in step (e.g. after signing in on a shared laptop)
      const j = sub.toJSON();
      await api.post('/notifications/push/subscribe', { endpoint: j.endpoint, keys: j.keys }).catch(() => undefined);
      return setState('on');
    }
    setState('off');
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const enable = useCallback(async () => {
    setBusy(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') return setState(permission === 'denied' ? 'blocked' : 'off');
      const { publicKey } = await api.get<{ publicKey: string | null }>('/notifications/push/key');
      if (!publicKey) return setState('unavailable');
      const reg = await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toKey(publicKey) }));
      const j = sub.toJSON();
      await api.post('/notifications/push/subscribe', { endpoint: j.endpoint, keys: j.keys });
      setState('on');
    } finally {
      setBusy(false);
    }
  }, []);

  const disable = useCallback(async () => {
    setBusy(true);
    try {
      const sub = await currentSubscription();
      if (sub) {
        await api.post('/notifications/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => undefined);
        await sub.unsubscribe();
      }
      setState('off');
    } finally {
      setBusy(false);
    }
  }, []);

  return { state, busy, enable, disable };
}
