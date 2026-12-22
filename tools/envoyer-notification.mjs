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
const api = (process.env.PUSH_API_URL || '').replace(/\/+$/, '');
const jeton = process.env.PUSH_ADMIN_TOKEN || '';
if (!api || !jeton) {
  console.error('PUSH_API_URL et PUSH_ADMIN_TOKEN sont nécessaires (voir serveur-push/README.md).');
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
