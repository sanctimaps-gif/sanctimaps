/**
 * Fabrique une paire de clés VAPID pour les notifications Push.
 *
 *   node tools/vapid-cles.mjs
 *
 * La clé publique va dans `push-config.json` (elle n'a rien de secret) et dans
 * le secret VAPID_PUBLIC_KEY du serveur ; la clé privée va SEULEMENT dans le
 * secret VAPID_PRIVATE_KEY du serveur (Cloudflare). Ne la publiez jamais, ne la
 * versez pas au dépôt. Changer de clés désabonne tous les téléphones.
 */
import { webcrypto } from 'node:crypto';

const b64u = (b) => Buffer.from(b).toString('base64url');
const paire = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const jwk = await webcrypto.subtle.exportKey('jwk', paire.privateKey);
const publique = b64u(await webcrypto.subtle.exportKey('raw', paire.publicKey));

// --json : pour l'atelier de déploiement, qui dépose les clés sans les afficher.
if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ publicKey: publique, privateKey: jwk.d }));
  process.exit(0);
}
console.log('Clé publique  (VAPID_PUBLIC_KEY, et "vapidPublicKey" dans push-config.json) :');
console.log(publique);
console.log('\nClé privée    (VAPID_PRIVATE_KEY — secret, uniquement sur le serveur) :');
console.log(jwk.d);
console.log('\nMot de passe d’administration proposé (ADMIN_TOKEN — secret) :');
console.log(b64u(webcrypto.getRandomValues(new Uint8Array(24))));
