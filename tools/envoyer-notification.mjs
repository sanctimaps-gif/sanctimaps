/**
 * Envoie une notification à tous les abonnés, par le serveur des notifications.
 *
 *   PUSH_API_URL=https://sanctimaps-push.<compte>.workers.dev \
 *   PUSH_ADMIN_TOKEN=… \
 *   node tools/envoyer-notification.mjs "Titre" "Message" [lien]
 *
 * Le lien est relatif au site (« calendrier/25-decembre/ ») ou complet. Sans
 * argument, l'outil affiche seulement le nombre d'abonnés. Aussi lancé par
 * l'atelier « Envoyer une notification » de GitHub (onglet Actions).
 */
import { readFileSync } from 'node:fs';

// L'adresse du serveur : PUSH_API_URL, ou celle que l'atelier de déploiement a
// écrite dans push-config.json.
let enConfig = '';
try { enConfig = JSON.parse(readFileSync(new URL('../push-config.json', import.meta.url), 'utf8')).api || ''; } catch { /* absent */ }
const api = (process.env.PUSH_API_URL || enConfig).replace(/\/+$/, '');
const jeton = process.env.PUSH_ADMIN_TOKEN || '';
if (!api || !jeton) {
  console.error('Il faut l’adresse du serveur (push-config.json, rempli par l’atelier « Installer les notifications », ou PUSH_API_URL) et PUSH_ADMIN_TOKEN (voir serveur-push/README.md).');
  process.exit(1);
}
const [titre, message, lien] = process.argv.slice(2);
const entetes = { Authorization: `Bearer ${jeton}`, 'Content-Type': 'application/json' };

const etat = await (await fetch(`${api}/etat`, { headers: entetes })).json();
console.log(`Serveur : ${etat.configure ? 'configuré' : 'CLÉS VAPID MANQUANTES'} · ${etat.abonnes ?? '?'} abonnés`);
if (!titre && !message) process.exit(etat.ok ? 0 : 1);

const res = await fetch(`${api}/envoyer`, { method: 'POST', headers: entetes, body: JSON.stringify({ title: titre, body: message || '', url: lien || '' }) });
const bilan = await res.json();
console.log(`Envoyés : ${bilan.envoyes ?? 0} · expirés (effacés) : ${bilan.expires ?? 0} · erreurs : ${bilan.erreurs ?? 0}`
  + `${bilan.details?.length ? ` (${bilan.details.join(', ')})` : ''}`);
process.exit(res.ok && bilan.ok ? 0 : 1);
