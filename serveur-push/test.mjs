/**
 * Vérifie le serveur des notifications, sans réseau ni compte Cloudflare.
 *
 *   node serveur-push/test.mjs
 *
 * - le chiffrement « aes128gcm » (RFC 8291) : un message chiffré par le serveur
 *   est déchiffré ici par une implémentation indépendante (node:crypto), comme
 *   le ferait le téléphone ;
 * - la signature VAPID (RFC 8292) : vérifiée avec la clé publique ;
 * - les routes : abonnement, refus des adresses étrangères, essai et son délai
 *   d'une minute, envoi à tous réservé à l'administrateur, abonnement expiré
 *   (410) effacé, état ;
 * - la tournée du saint du jour : envoyée à l'heure de l'abonné, une seule fois
 *   par jour.
 */
import assert from 'node:assert/strict';
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify, webcrypto } from 'node:crypto';
import { chiffrer, deB64u, enteteVapid, heureLocale, repondre, tourneeDuJour } from './worker.js';

let ok = 0;
const vu = (texte) => { ok += 1; console.log(`  ✓ ${texte}`); };

// ----------------------------------------------------------- clés de test
const b64u = (b) => Buffer.from(b).toString('base64url');
const vapid = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
const VAPID_PUBLIC_KEY = b64u(await webcrypto.subtle.exportKey('raw', vapid.publicKey));
const VAPID_PRIVATE_KEY = (await webcrypto.subtle.exportKey('jwk', vapid.privateKey)).d;

/** Un « téléphone » : sa paire de clés et son secret d'authentification. */
function telephone(endpoint) {
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  const auth = randomBytes(16);
  return { ecdh, auth, sub: { endpoint, keys: { p256dh: b64u(ecdh.getPublicKey()), auth: b64u(auth) } } };
}

/** Déchiffre comme le ferait le navigateur (RFC 8291), avec node:crypto seulement. */
function dechiffrer(corps, tel) {
  const buf = Buffer.from(corps);
  const salt = buf.subarray(0, 16);
  const rs = buf.readUInt32BE(16);
  const idlen = buf[20];
  const asPublic = buf.subarray(21, 21 + idlen);
  const chiffre = buf.subarray(21 + idlen);
  assert.equal(rs, 4096);
  const shared = tel.ecdh.computeSecret(asPublic);
  const uaPublic = tel.ecdh.getPublicKey();
  const ikm = Buffer.from(hkdfSync('sha256', shared, tel.auth, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]), 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(chiffre.subarray(chiffre.length - 16));
  const clair = Buffer.concat([d.update(chiffre.subarray(0, chiffre.length - 16)), d.final()]);
  assert.equal(clair[clair.length - 1], 2, 'délimiteur du dernier enregistrement');
  return clair.subarray(0, clair.length - 1).toString('utf8');
}

console.log('Chiffrement et VAPID');
{
  const tel = telephone('https://fcm.googleapis.com/fcm/send/abc');
  const message = JSON.stringify({ title: 'Saint du jour', body: 'Thérèse de Lisieux — é à ç' });
  const corps = await chiffrer(message, tel.sub.keys.p256dh, tel.sub.keys.auth);
  assert.equal(dechiffrer(corps, tel), message);
  vu('un message chiffré par le serveur se déchiffre comme sur le téléphone (RFC 8291)');

  const entete = await enteteVapid('https://web.push.apple.com/QGuQyavXutnMH', { publicKey: VAPID_PUBLIC_KEY, privateKey: VAPID_PRIVATE_KEY, subject: 'https://sanctimaps.fr' });
  const [, jeton, k] = /^vapid t=([^,]+), k=(.+)$/.exec(entete);
  assert.equal(k, VAPID_PUBLIC_KEY);
  const [h, c, sig] = jeton.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { typ: 'JWT', alg: 'ES256' });
  const corpsJwt = JSON.parse(Buffer.from(c, 'base64url'));
  assert.equal(corpsJwt.aud, 'https://web.push.apple.com');
  assert.equal(corpsJwt.sub, 'https://sanctimaps.fr');
  assert.ok(corpsJwt.exp > Date.now() / 1000 && corpsJwt.exp <= Date.now() / 1000 + 24 * 3600);
  const pub = deB64u(VAPID_PUBLIC_KEY);
  const cle = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33)) }, format: 'jwk' });
  assert.ok(verify('sha256', Buffer.from(`${h}.${c}`), { key: cle, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
  vu('le jeton VAPID est signé ES256, pour l’origine du service Push, valable moins de 24 h');
}

// --------------------------------------------------------- serveur simulé
const kv = new Map();
const SUBS = {
  get: async (k, type) => (kv.has(k) ? (type === 'json' ? JSON.parse(kv.get(k)) : kv.get(k)) : null),
  put: async (k, v) => { kv.set(k, v); },
  delete: async (k) => { kv.delete(k); },
  list: async ({ prefix }) => ({ keys: [...kv.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }),
};
const env = { SUBS, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, ADMIN_TOKEN: 'secret-admin', VAPID_SUBJECT: 'https://sanctimaps.fr',
  ALLOWED_ORIGINS: 'https://sanctimaps.fr', SITE_URL: 'https://sanctimaps.fr/' };

const recus = []; // ce que les services Push ont reçu
const statuts = new Map(); // endpoint → statut à rendre
const telephones = new Map();
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.includes('/data/')) {
    const { jour } = heureLocale('Europe/Paris', globalThis.__date || new Date());
    if (u.endsWith('/data/generated/calendar.json')) return new Response(JSON.stringify({ [jour]: { u: 'aujourdhui', s: [{ n: 'Saint Test' }, { n: 'Sainte Essai' }] } }), { status: 200 });
    return new Response('{}', { status: 200 }); // pas de célébration AELF ni d'ordre ce jour-là
  }
  recus.push({ url: u, init });
  return new Response('', { status: statuts.get(u) ?? 201 });
};

const appel = (methode, chemin, corps, entetes = {}) => repondre(new Request(`https://push.example${chemin}`, {
  method: methode, headers: { 'Content-Type': 'application/json', Origin: 'https://sanctimaps.fr', ...entetes },
  body: corps ? JSON.stringify(corps) : undefined,
}), env, { waitUntil: (p) => p });

console.log('Routes');
{
  const r = await appel('GET', '/cle');
  assert.equal((await r.json()).publicKey, VAPID_PUBLIC_KEY);
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), 'https://sanctimaps.fr');
  vu('GET /cle rend la clé publique, avec CORS pour sanctimaps.fr');

  for (const [nom, endpoint] of [['apple', 'https://web.push.apple.com/QGuQyavXutnMH'], ['google', 'https://fcm.googleapis.com/fcm/send/xyz'], ['mozilla', 'https://updates.push.services.mozilla.com/wpush/v2/aaa']]) {
    const tel = telephone(endpoint); telephones.set(nom, tel);
    const res = await appel('POST', '/abonnement', { subscription: tel.sub, heure: 8, fuseau: 'Europe/Paris', lang: 'fr' });
    assert.equal(res.status, 200);
  }
  assert.equal(kv.size, 3);
  vu('trois abonnements (Apple, Google, Mozilla) enregistrés');

  const mechant = telephone('https://evil.example/collect');
  assert.equal((await appel('POST', '/abonnement', { subscription: mechant.sub })).status, 400);
  assert.equal((await appel('POST', '/abonnement', { subscription: { endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: 'abc', auth: 'x' } } })).status, 400);
  vu('une adresse étrangère aux services Push, ou des clés invalides, sont refusées');

  const apple = telephones.get('apple');
  let res = await appel('POST', '/essai', { endpoint: apple.sub.endpoint });
  assert.equal(res.status, 200);
  const envoi = recus.at(-1);
  assert.equal(envoi.url, apple.sub.endpoint);
  assert.equal(envoi.init.headers['Content-Encoding'], 'aes128gcm');
  assert.equal(envoi.init.headers.TTL, '86400');
  assert.match(envoi.init.headers.Authorization, /^vapid t=.+, k=/);
  const message = JSON.parse(dechiffrer(envoi.init.body, apple));
  assert.equal(message.title, '🔔 Notifications activées');
  assert.match(message.body, /08:00/);
  vu('POST /essai envoie au seul téléphone demandé, chiffré et signé (en-têtes TTL, Content-Encoding, Authorization)');
  res = await appel('POST', '/essai', { endpoint: apple.sub.endpoint });
  assert.equal(res.status, 429);
  vu('un second essai dans la minute est refusé');

  assert.equal((await appel('POST', '/envoyer', { title: 'x', body: 'y' })).status, 401);
  assert.equal((await appel('POST', '/envoyer', { title: 'x', body: 'y' }, { Authorization: 'Bearer faux' })).status, 401);
  vu('l’envoi à tous est refusé sans le mot de passe d’administration');

  statuts.set(telephones.get('mozilla').sub.endpoint, 410);
  statuts.set(telephones.get('google').sub.endpoint, 500);
  const avant = recus.length;
  res = await appel('POST', '/envoyer', { title: 'Noël', body: 'Joyeux Noël', url: 'calendrier/25-decembre/' }, { Authorization: 'Bearer secret-admin' });
  const bilan = await res.json();
  assert.equal(bilan.abonnes, 3); assert.equal(bilan.envoyes, 1); assert.equal(bilan.expires, 1); assert.equal(bilan.erreurs, 1);
  assert.equal(recus.length - avant, 3);
  assert.equal(kv.size, 2, 'l’abonnement expiré (410) est effacé, celui en erreur 500 est gardé');
  const pourApple = recus.slice(avant).find((x) => x.url === apple.sub.endpoint);
  const m = JSON.parse(dechiffrer(pourApple.init.body, apple));
  assert.equal(m.url, 'https://sanctimaps.fr/calendrier/25-decembre/');
  vu('POST /envoyer écrit à tous ; un abonnement expiré (410) est effacé, une erreur 500 est comptée et gardée');

  const etat = await (await appel('GET', '/etat', null, { Authorization: 'Bearer secret-admin' })).json();
  assert.equal(etat.abonnes, 2); assert.equal(etat.configure, true);
  vu('GET /etat donne le nombre d’abonnés');

  res = await appel('POST', '/essai', { endpoint: 'https://fcm.googleapis.com/inconnu' });
  assert.equal(res.status, 404);
  vu('un essai pour un abonnement inconnu du serveur est refusé (404)');

  await appel('POST', '/desabonnement', { endpoint: telephones.get('google').sub.endpoint });
  assert.equal(kv.size, 1);
  vu('POST /desabonnement efface l’abonnement');
}

console.log('Tournée du saint du jour');
{
  statuts.clear();
  const { heure } = heureLocale('Europe/Paris');
  const apple = telephones.get('apple');
  await appel('POST', '/abonnement', { subscription: apple.sub, heure: [6, 7, 8, 9, 10, 12, 18, 20, 21].includes(heure) ? heure : 8, fuseau: 'Europe/Paris' });
  const autre = telephone('https://fcm.googleapis.com/fcm/send/autre-heure');
  await appel('POST', '/abonnement', { subscription: autre.sub, heure: heure === 6 ? 7 : 6, fuseau: 'Europe/Paris' });
  const heures = [6, 7, 8, 9, 10, 12, 18, 20, 21];
  // Une heure fixe de la journée, à Paris, où l'abonné Apple attend son message.
  const cible = heures.includes(heure) ? new Date() : (() => { const d = new Date(); d.setUTCHours(7, 2, 0, 0); return d; })();
  const h8 = heureLocale('Europe/Paris', cible).heure;
  await appel('POST', '/abonnement', { subscription: apple.sub, heure: h8, fuseau: 'Europe/Paris' });
  const avant = recus.length;
  globalThis.__date = cible;
  let bilan = await tourneeDuJour(env, cible);
  assert.equal(bilan.envoyes, 1);
  const msg = JSON.parse(dechiffrer(recus.at(-1).init.body, apple));
  assert.equal(msg.title, '🕯️ Saint Test');
  assert.match(msg.body, /Aussi fêtés : Sainte Essai/);
  assert.match(msg.url, /calendrier\/aujourdhui\/$/);
  assert.equal(recus.length - avant, 1, 'l’abonné d’une autre heure n’a rien reçu');
  vu(`le saint du jour part à l’heure de l’abonné (${h8} h, Europe/Paris), et à lui seul`);
  bilan = await tourneeDuJour(env, cible);
  assert.equal(bilan.envoyes, 0);
  vu('une seconde tournée le même jour n’envoie rien de plus');
}

console.log(`\n${ok} vérifications passées.`);
