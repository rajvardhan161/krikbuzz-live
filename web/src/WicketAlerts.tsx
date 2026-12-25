import { Bell, BellRing } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from './api.ts';

const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && import.meta.env.PROD;
const toBytes = (key: string) => Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export function WicketAlerts({ matchId }: { matchId: string }) {
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  useEffect(() => {
    if (supported) void navigator.serviceWorker.ready.then((r) => r.pushManager.getSubscription()).then((s) => setOn(!!s));
  }, []);
  useEffect(() => {
    if (!note) return;
    const timer = window.setTimeout(() => setNote(''), 5000);
    return () => window.clearTimeout(timer);
  }, [note]);
  if (!supported) return null;

  const toggle = async () => {
    setBusy(true); setNote('');
    try {
      const registration = await navigator.serviceWorker.ready;
      const existing = await registration.pushManager.getSubscription();
      if (existing) {
        await existing.unsubscribe();
        setOn(false);
        await api('POST', '/push/unsubscribe', { endpoint: existing.endpoint });
      } else {
        if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications are blocked in your browser settings.');
        const { publicKey } = await api<{ publicKey: string }>('GET', '/push/key');
        const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(publicKey) });
        const { endpoint, keys } = subscription.toJSON();
        await api('POST', '/push/subscribe', { matchId, subscription: { endpoint, keys } });
        setOn(true);
      }
    } catch (e) { setNote((e as Error).message); }
    setBusy(false);
  };
  return (
    <>
      <button className="icon" aria-pressed={on} aria-label="Wicket alerts" title={`Wicket alerts are ${on ? 'on' : 'off'}`} onClick={toggle} disabled={busy}>
        {on ? <BellRing aria-hidden="true" size={22} /> : <Bell aria-hidden="true" size={22} />}
      </button>
      {note && <span className="toast" role="alert">{note}</span>}
    </>
  );
}
