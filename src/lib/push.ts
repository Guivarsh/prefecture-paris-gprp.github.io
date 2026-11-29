import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { unwrap } from '@/lib/useQuery';
import { b64url, fromB64url } from '@shared/webpush.ts';

/** Enregistre le service worker (notifications) en production. */
export function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return;
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined); });
}

export const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

/** Nom lisible de l'appareil (« iPhone – Safari », « Windows – Edge »…). */
export function deviceLabel(ua = navigator.userAgent): string {
  const os = /iphone/i.test(ua) ? 'iPhone' : /ipad/i.test(ua) ? 'iPad' : /android/i.test(ua) ? 'Android' : /windows/i.test(ua) ? 'Windows'
    : /mac os/i.test(ua) ? 'Mac' : /linux/i.test(ua) ? 'Linux' : 'Appareil';
  const browser = /edg\//i.test(ua) ? 'Edge' : /opr\//i.test(ua) ? 'Opera' : /samsungbrowser/i.test(ua) ? 'Samsung Internet' : /firefox|fxios/i.test(ua) ? 'Firefox'
    : /chrome|crios/i.test(ua) ? 'Chrome' : /safari/i.test(ua) ? 'Safari' : 'Navigateur';
  return `${os} – ${browser}`;
}

async function publicKey(): Promise<string> {
  const k = unwrap(await supabase.rpc('push_public_key')) as string | null;
  if (k) return k;
  // Premier usage : le service d'envoi prépare ses clés.
  const { data, error } = await supabase.functions.invoke('push-dispatch', { body: { action: 'init' } });
  if (error || !(data as { publicKey?: string })?.publicKey) {
    throw new Error('Le service de notifications n’est pas encore déployé (fonction push-dispatch). Prévenez un administrateur.');
  }
  return (data as { publicKey: string }).publicKey;
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration('/');
  return (await reg?.pushManager.getSubscription()) ?? null;
}

/** Active les notifications sur cet appareil (demande l'autorisation du navigateur). */
export async function enablePush(): Promise<void> {
  if (!pushSupported()) throw new Error('Ce navigateur ne gère pas les notifications.');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Notifications refusées par le navigateur : autorisez-les dans les réglages du site.');
  const reg = (await navigator.serviceWorker.getRegistration('/')) ?? (await navigator.serviceWorker.register('/sw.js', { scope: '/' }));
  await navigator.serviceWorker.ready;
  const key = await publicKey();
  let sub = await reg.pushManager.getSubscription();
  // Clé du serveur changée : nouvel abonnement.
  if (sub && sub.options.applicationServerKey && b64url(new Uint8Array(sub.options.applicationServerKey)) !== key) { await sub.unsubscribe(); sub = null; }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64url(key) as unknown as BufferSource });
  const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  unwrap(await supabase.rpc('push_subscribe', { p_endpoint: json.endpoint, p_p256dh: json.keys.p256dh, p_auth: json.keys.auth, p_label: deviceLabel() }));
}

export async function disablePush(): Promise<void> {
  const sub = await currentSubscription();
  if (!sub) return;
  unwrap(await supabase.rpc('push_unsubscribe', { p_id: null, p_endpoint: sub.endpoint }));
  await sub.unsubscribe();
}

/** Envoie une notification de test à tous les appareils, sans attendre l'envoi planifié. */
export async function sendTest(): Promise<void> {
  unwrap(await supabase.rpc('push_test'));
  const { error } = await supabase.functions.invoke('push-dispatch', { body: { action: 'run' } });
  if (error) throw new Error('Test enregistré, mais le service d’envoi ne répond pas (fonction push-dispatch non déployée ?).');
}

interface BeforeInstallPromptEvent extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }
let deferred: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e as BeforeInstallPromptEvent; listeners.forEach((l) => l()); });
  window.addEventListener('appinstalled', () => { deferred = null; listeners.forEach((l) => l()); });
}

/** Installation sur l'écran d'accueil : invite native (Android, Chrome, Edge) ou consignes (iPhone). */
export function useInstall() {
  const [, force] = useState(0);
  useEffect(() => { const l = () => force((n) => n + 1); listeners.add(l); return () => { listeners.delete(l); }; }, []);
  return {
    installed: isStandalone(),
    canPrompt: deferred !== null,
    ios: isIOS(),
    prompt: async () => { if (!deferred) return false; await deferred.prompt(); const r = await deferred.userChoice; deferred = null; force((n) => n + 1); return r.outcome === 'accepted'; },
  };
}
