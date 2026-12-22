/**
 * Les notifications Push : le saint du jour, même application fermée.
 *
 * Le téléphone s'abonne auprès de son service Push (Apple, Google, Mozilla),
 * puis confie l'abonnement au serveur des notifications (serveur-push/), qui
 * enverra le message chaque jour à l'heure choisie — ou quand on le décide.
 * C'est le seul mécanisme qui réveille une application fermée, y compris sur
 * iPhone, à trois conditions :
 *
 * - iOS 16.4 ou plus récent ;
 * - l'application posée sur l'écran d'accueil depuis Safari, et ouverte depuis
 *   son icône (Safari seul ne reçoit rien) ;
 * - l'autorisation demandée après un geste de l'utilisateur (un toucher sur un
 *   bouton), jamais d'office.
 *
 * L'adresse du serveur et la clé publique VAPID sont dans `push-config.json`,
 * à la racine du site : tant qu'elles sont vides, la partie le dit et ne
 * propose rien.
 */

import { estInstallee } from './install.js';

let config = null;

/** La configuration du serveur, lue une fois. */
export async function configPush() {
  if (config) return config;
  try {
    const res = await fetch(new URL('push-config.json', document.baseURI), { cache: 'no-cache' });
    const brut = res.ok ? await res.json() : {};
    config = { api: String(brut.api || '').replace(/\/+$/, ''), cle: String(brut.vapidPublicKey || '') };
  } catch {
    config = { api: '', cle: '' };
  }
  return config;
}

/** Ce navigateur sait-il recevoir des notifications Push ? */
export function pushConnu() {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator
    && 'PushManager' in window && typeof Notification !== 'undefined';
}

/** iPhone ou iPad (un iPad récent se présente comme un Mac tactile). */
export function estIOS() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  return /iPhone|iPod|iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

function cleOctets(base64url) {
  const s = base64url.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function abonnementActuel() {
  const registration = await navigator.serviceWorker.ready;
  return registration.pushManager.getSubscription();
}

/**
 * Où en est-on.
 *
 *   'nonConfigure'  le serveur n'est pas encore configuré (push-config.json)
 *   'aInstaller'    iPhone : l'application doit être ouverte depuis l'écran d'accueil
 *   'inconnu'       ce navigateur ne connaît pas Web Push (iOS < 16.4…)
 *   'refuse'        les notifications sont refusées pour ce site
 *   'actif'         abonné : le serveur peut écrire à ce téléphone
 *   'possible'      tout est réuni, il n'attend qu'un toucher
 */
export async function etatPush() {
  const { api, cle } = await configPush();
  if (!api || !cle) return 'nonConfigure';
  // Sur iPhone, l'API Push n'existe que dans l'application ouverte depuis
  // l'écran d'accueil : dans Safari, on explique d'abord comment l'y poser.
  if (estIOS() && !estInstallee()) return 'aInstaller';
  if (!pushConnu()) return 'inconnu';
  if (Notification.permission === 'denied') return 'refuse';
  try {
    const sub = await abonnementActuel();
    return sub && Notification.permission === 'granted' ? 'actif' : 'possible';
  } catch {
    return 'possible';
  }
}

async function poster(chemin, corps) {
  const { api } = await configPush();
  const res = await fetch(`${api}${chemin}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corps),
  });
  let data = {};
  try { data = await res.json(); } catch { /* réponse vide */ }
  if (!res.ok) throw Object.assign(new Error(data.erreur || `serveur : ${res.status}`), { status: res.status });
  return data;
}

function fuseau() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Paris'; } catch { return 'Europe/Paris'; }
}

/**
 * S'abonne, et confie l'abonnement au serveur.
 *
 * À appeler directement depuis le toucher d'un bouton : Safari n'accorde la
 * demande d'autorisation que dans le geste lui-même. C'est pourquoi la
 * demande part avant tout autre `await`.
 * Rend 'actif', 'refuse', 'aInstaller', 'inconnu', 'nonConfigure' ou 'serveur'
 * (abonné, mais le serveur n'a pas répondu).
 */
export async function activerPush({ heure, lang }) {
  if (!pushConnu()) return estIOS() && !estInstallee() ? 'aInstaller' : 'inconnu';
  const permission = Notification.permission === 'granted'
    ? Promise.resolve('granted') : Notification.requestPermission();
  const { api, cle } = await configPush();
  if (!api || !cle) return 'nonConfigure';
  if ((await permission) !== 'granted') return 'refuse';
  const registration = await navigator.serviceWorker.ready;
  let sub = await registration.pushManager.getSubscription();
  // Un abonnement fait avec une autre clé (clés VAPID changées) ne sert plus.
  const autreCle = sub?.options?.applicationServerKey
    && new Uint8Array(sub.options.applicationServerKey).join() !== cleOctets(cle).join();
  if (sub && autreCle) { await sub.unsubscribe().catch(() => undefined); sub = null; }
  sub ||= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: cleOctets(cle) });
  try {
    await poster('/abonnement', { subscription: sub.toJSON(), heure, fuseau: fuseau(), lang });
    return 'actif';
  } catch {
    return 'serveur';
  }
}

/** Change l'heure du saint du jour (l'abonnement reste le même). */
export async function heurePush(heure, lang) {
  const sub = await abonnementActuel().catch(() => null);
  if (!sub) return false;
  try { await poster('/abonnement', { subscription: sub.toJSON(), heure, fuseau: fuseau(), lang }); return true; } catch { return false; }
}

/** Se désabonne, ici et sur le serveur. */
export async function desactiverPush() {
  const sub = await abonnementActuel().catch(() => null);
  if (!sub) return;
  await poster('/desabonnement', { endpoint: sub.endpoint }).catch(() => undefined);
  await sub.unsubscribe().catch(() => undefined);
}

/**
 * Demande au serveur une notification d'essai, tout de suite ou après
 * ``delai`` secondes — le temps de fermer l'application pour vérifier qu'elle
 * arrive bien application fermée. Rend 'envoye', 'programme', ou un message
 * d'erreur.
 */
export async function essaiPush(delai = 0) {
  const sub = await abonnementActuel().catch(() => null);
  if (!sub) return 'pas d’abonnement sur ce téléphone';
  try {
    const r = await poster('/essai', { endpoint: sub.endpoint, delai });
    return r.programme ? 'programme' : 'envoye';
  } catch (e) {
    return e.message || 'échec';
  }
}
