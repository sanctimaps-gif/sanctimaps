/**
 * Le serveur des notifications de SanctiMaps — un Cloudflare Worker.
 *
 * Le site est fait de fichiers posés sur GitHub Pages : il n'a pas de serveur,
 * et un site sans serveur ne peut pas réveiller un téléphone dont l'application
 * est fermée. Web Push le peut, à condition que quelqu'un garde la liste des
 * abonnés et envoie les messages. C'est tout ce que fait ce fichier :
 *
 *   GET  /cle             la clé publique VAPID (pour s'abonner)
 *   POST /abonnement      enregistre (ou met à jour) un abonnement Push
 *   POST /desabonnement   l'efface
 *   POST /essai           envoie une notification d'essai à cet abonnement seul
 *   POST /envoyer         (administrateur) envoie une notification à tous
 *   GET  /etat            (administrateur) combien d'abonnés
 *   chaque heure (cron)   le saint du jour, à l'heure choisie par chacun
 *
 * Aucune dépendance : le chiffrement des messages (RFC 8291) et la signature
 * VAPID (RFC 8292) se font avec Web Crypto, présent dans le Worker. Les
 * abonnements dorment dans un espace KV ; un abonnement que le service Push
 * déclare expiré (404, 410) est effacé aussitôt.
 *
 * Configuration (voir serveur-push/README.md) :
 *   KV       SUBS                  l'espace des abonnements
 *   secret   VAPID_PUBLIC_KEY      clé publique, base64url (65 octets)
 *   secret   VAPID_PRIVATE_KEY     clé privée, base64url (32 octets)
 *   secret   ADMIN_TOKEN           mot de passe des envois à tous
 *   variable VAPID_SUBJECT         « mailto:… » ou « https://sanctimaps.fr »
 *   variable ALLOWED_ORIGINS       origines autorisées, séparées par des virgules
 *   variable SITE_URL              https://sanctimaps.fr/ (calendrier, liens)
 */

const enc = new TextEncoder();

// ------------------------------------------------------------- base64url

export function b64u(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function deB64u(text) {
  const s = String(text).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) { out.set(p, i); i += p.length; }
  return out;
};

async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

// ------------------------------------------------- chiffrement (RFC 8291)

/**
 * Chiffre ``payload`` pour un abonnement, au format « aes128gcm ».
 * ``p256dh`` et ``auth`` viennent de l'abonnement du navigateur.
 */
export async function chiffrer(payload, p256dh, auth, { salt = crypto.getRandomValues(new Uint8Array(16)) } = {}) {
  const uaPublic = deB64u(p256dh);
  const authSecret = deB64u(auth);
  const local = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, local.privateKey, 256));

  const keyInfo = concat(enc.encode('WebPush: info\0'), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, shared, keyInfo, 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

  // Un seul enregistrement : le message, puis l'octet 0x02 qui dit « le dernier ».
  const clair = concat(typeof payload === 'string' ? enc.encode(payload) : payload, new Uint8Array([2]));
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const chiffre = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, clair));

  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096);
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, chiffre);
}

// ------------------------------------------------------ VAPID (RFC 8292)

/** L'en-tête Authorization d'un envoi vers ``endpoint``. */
export async function enteteVapid(endpoint, { publicKey, privateKey, subject }) {
  const pub = deB64u(publicKey);
  const jwk = { kty: 'EC', crv: 'P-256', d: privateKey, x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)), ext: true };
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const corps = {
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: subject || 'https://sanctimaps.fr',
  };
  const jeton = `${b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))}.${b64u(enc.encode(JSON.stringify(corps)))}`;
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(jeton));
  return `vapid t=${jeton}.${b64u(signature)}, k=${publicKey}`;
}

// ------------------------------------------------------------------ envoi

/** Les services Push des navigateurs : on n'envoie nulle part ailleurs. */
const SERVICES = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/,
  /\.notify\.windows\.com$/, /^push\.services\.mozilla\.com$/, /(^|\.)push\.services\.mozilla\.com$/];

export function abonnementValide(sub) {
  try {
    const url = new URL(sub?.endpoint);
    return url.protocol === 'https:' && SERVICES.some((re) => re.test(url.hostname))
      && typeof sub.keys?.p256dh === 'string' && typeof sub.keys?.auth === 'string'
      && deB64u(sub.keys.p256dh).length === 65 && deB64u(sub.keys.auth).length >= 16;
  } catch { return false; }
}

/**
 * Envoie un message à un abonnement. Rend ``{ ok, status, expire }`` : un
 * abonnement « expiré » (404 ou 410) est à effacer.
 */
export async function envoyer(sub, message, env, { ttl = 86400, urgence = 'normal' } = {}) {
  const corps = await chiffrer(JSON.stringify(message), sub.keys.p256dh, sub.keys.auth);
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await enteteVapid(sub.endpoint, {
        publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT,
      }),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(ttl),
      Urgency: urgence,
      ...(message.tag ? { Topic: String(message.tag).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) } : {}),
    },
    body: corps,
  });
  return { ok: res.status >= 200 && res.status < 300, status: res.status, expire: res.status === 404 || res.status === 410 };
}

// ------------------------------------------------------------ abonnements

async function cleDe(endpoint) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(endpoint)));
  return `sub:${[...h].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

async function tousLesAbonnes(env) {
  const out = [];
  let cursor;
  do {
    const page = await env.SUBS.list({ prefix: 'sub:', cursor });
    for (const k of page.keys) {
      const v = await env.SUBS.get(k.name, 'json');
      if (v) out.push({ cle: k.name, ...v });
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return out;
}

/** Envoie, et efface l'abonnement s'il a expiré. */
async function envoyerEtRanger(entree, message, env) {
  try {
    const r = await envoyer(entree.subscription, message, env);
    if (r.expire) await env.SUBS.delete(entree.cle);
    return r;
  } catch (e) {
    return { ok: false, status: 0, erreur: String(e?.message || e) };
  }
}

// -------------------------------------------------------- saint du jour

const HEURES = [6, 7, 8, 9, 10, 12, 18, 20, 21];

/** L'heure, le jour (« 12-22 ») et la date (« 2026-12-22 ») dans le fuseau de l'abonné. */
export function heureLocale(fuseau, date = new Date()) {
  const fmt = (tz) => new Intl.DateTimeFormat('fr-FR', { timeZone: tz, hour: 'numeric', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'long' })
    .formatToParts(date);
  let parts;
  try { parts = fmt(fuseau || 'Europe/Paris'); } catch { parts = fmt('Europe/Paris'); }
  const v = (t) => parts.find((p) => p.type === t)?.value;
  return { heure: Number(v('hour')), jour: `${v('month')}-${v('day')}`, iso: `${v('year')}-${v('month')}-${v('day')}`, semaine: v('weekday') };
}

async function lireJson(env, cache, cle, chemin) {
  if (cle in cache) return cache[cle];
  try {
    const res = await fetch(new URL(chemin, env.SITE_URL || 'https://sanctimaps.fr/'), { cf: { cacheTtl: 3600 } });
    cache[cle] = res.ok ? await res.json() : null;
  } catch { cache[cle] = null; }
  return cache[cle];
}

const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const DEGRE = /^(f[êe]te|solennit[ée]|m[ée]moire|m[ée]moire facultative)( du seigneur| de la vierge marie)?$/i;

/** « jeudi 1er octobre » */
function dateLisible(jour, semaine = '') {
  const [m, d] = jour.split('-').map(Number);
  return `${semaine ? `${semaine} ` : ''}${d === 1 ? '1er' : d} ${MOIS[m - 1]}`.trim();
}

/** « S. Rémi, évêque » → « Saint Rémi, évêque » ; sans « Mémoire facultative ». */
function joli(titre) {
  return String(titre || '')
    .replace(/\s*[.,]?\s*M[ée]moire facultative\.?$/i, '')
    .replace(/\s*\((?:dimanche|psautier[^)]*)\)/gi, '')
    .replace(/^Ss\.?\s+/, 'Saints ').replace(/^S\.\s+/, 'Saint ').replace(/^St\s+/, 'Saint ').replace(/^Ste\s+/, 'Sainte ')
    .replace(/ ; S\.\s+/g, ' ; Saint ').replace(/ et S\.\s+/g, ' et saint ')
    .replace(/\s+/g, ' ')
    .trim()
    // « Sainte Thérèse de l'Enfant-Jésus, vierge » : la qualité reste dans la fiche.
    .replace(/,\s+(?=[a-zé])[^;]*$/u, '');
}

/** La célébration de l'AELF, si elle nomme quelque chose (non une simple férie). */
function celebration(aelf, iso) {
  const j = aelf?.jours?.[iso];
  if (!j) return null;
  const nom = (v) => v && !DEGRE.test(v) && !/^de la f[ée]rie$/i.test(v);
  const titre = [j.fete, j.jour_liturgique_nom, j.ligne1].find(nom) || '';
  const degre = j.degre || [j.ligne3, j.ligne2, j.fete].find((v) => v && DEGRE.test(v)) || '';
  if (!titre || /^(lundi|mardi|mercredi|jeudi|vendredi|samedi)\b/i.test(titre) || /^f[ée]rie/i.test(degre)
    || /^\d+\s*(?:er|e|ème)?\s+(?:janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre)$/i.test(titre)
    || (/dimanche/i.test(titre) && !degre)) return null;
  return { titre: joli(titre), degre: degre.replace(/ du Seigneur| de la Vierge Marie/i, ''), seigneur: / du Seigneur/i.test(degre) };
}

/** Un petit signe en tête du titre, selon ce qu'on fête. */
function signe(texte, fete) {
  if (/ange|archange/i.test(texte)) return '👼';
  if (fete?.seigneur || /nativit|noël|pâques|résurrection|ascension|pentecôte|seigneur|christ|trinité|sacré-c/i.test(texte)) return '✝️';
  if (/vierge marie|notre-dame|immacul|assomption/i.test(texte)) return '💙';
  if (fete && /solennit/i.test(fete.degre)) return '✨';
  return '🕯️';
}

const mots = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(' ')
  .filter((m) => m && !['saint', 'sainte', 'saints', 'bienheureux', 'bienheureuse', 'venerable', 'de', 'du', 'des', 'la', 'le', 'l', 'd', 'et'].includes(m));

/**
 * La notification du saint du jour : en titre la célébration du jour (AELF)
 * ou le saint principal (saintsdujour.fr), puis la date, puis les autres
 * saints fêtés. Rend null si le jour n'a rien.
 */
export function messageDuJour(cal, jour, site = 'https://sanctimaps.fr/', { aelf = null, ordre = null, iso = null, semaine = '' } = {}) {
  const entree = cal?.[jour];
  const saints = (entree?.s || []).map((s) => s.n);
  const fete = iso ? celebration(aelf, iso) : null;
  const principalSdj = ordre?.jours?.[jour]?.[0] || null;
  const principal = fete?.titre || (principalSdj ? joli(principalSdj) : saints[0]);
  if (!principal) return null;
  // Les autres : les saints du corpus que le titre ne nomme pas déjà.
  const dits = new Set(mots(principal));
  const autres = saints.filter((n) => { const m = mots(n); return !m.length || !dits.has(m[0]); });
  const date = dateLisible(jour, semaine);
  const ligne1 = `${date.charAt(0).toUpperCase()}${date.slice(1)}${fete?.degre ? ` · ${fete.degre}` : ''}`;
  const ligne2 = autres.length
    ? `Aussi fêtés : ${autres.slice(0, 3).join(', ')}${autres.length > 4 ? ` et ${autres.length - 3} autres` : autres.length === 4 ? ` et ${autres[3]}` : ''}`
    : '';
  return {
    title: `${signe(principal, fete)} ${principal}`,
    body: [ligne1, ligne2].filter(Boolean).join('\n'),
    url: new URL(entree?.u ? `calendrier/${entree.u}/` : '', site).href,
    tag: `saint-du-jour-${jour}`,
  };
}

/** Chaque heure : le saint du jour à ceux dont c'est l'heure, une fois par jour. */
export async function tourneeDuJour(env, date = new Date()) {
  const cache = {};
  const bilan = { vus: 0, envoyes: 0, expires: 0, erreurs: 0 };
  for (const entree of await tousLesAbonnes(env)) {
    bilan.vus += 1;
    if (entree.quotidien === false) continue;
    const { heure, jour, iso, semaine } = heureLocale(entree.fuseau, date);
    if (heure !== (entree.heure ?? 8) || entree.dernierJour === jour) continue;
    const message = messageDuJour(await lireJson(env, cache, 'cal', 'data/generated/calendar.json'), jour, env.SITE_URL || 'https://sanctimaps.fr/', {
      aelf: await lireJson(env, cache, 'aelf', 'data/aelf/calendrier.json'),
      ordre: await lireJson(env, cache, 'ordre', 'data/saintsdujour/ordre.json'),
      iso, semaine,
    });
    if (!message) continue;
    const r = await envoyerEtRanger(entree, message, env);
    if (r.ok) {
      bilan.envoyes += 1;
      const { cle, ...garde } = entree;
      await env.SUBS.put(cle, JSON.stringify({ ...garde, dernierJour: jour }));
    } else if (r.expire) bilan.expires += 1;
    else bilan.erreurs += 1;
  }
  return bilan;
}

// ------------------------------------------------------------------- HTTP

function cors(req, env) {
  const origine = req.headers.get('Origin') || '';
  const permises = String(env.ALLOWED_ORIGINS || 'https://sanctimaps.fr').split(',').map((s) => s.trim()).filter(Boolean);
  return {
    'Access-Control-Allow-Origin': permises.includes(origine) ? origine : permises[0] || '',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

const json = (data, status, entetes) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...entetes },
});

function admin(req, env) {
  const jeton = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  return Boolean(env.ADMIN_TOKEN) && jeton.length > 0 && jeton === env.ADMIN_TOKEN;
}

export async function repondre(req, env, ctx = { waitUntil: (p) => p }) {
  const url = new URL(req.url);
  const entetes = cors(req, env);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: entetes });
  const lire = async () => { try { return await req.json(); } catch { return null; } };

  if (req.method === 'GET' && url.pathname === '/cle') {
    return json({ publicKey: env.VAPID_PUBLIC_KEY || null }, 200, entetes);
  }

  if (req.method === 'POST' && url.pathname === '/abonnement') {
    const d = await lire();
    const sub = d?.subscription;
    if (!abonnementValide(sub)) return json({ ok: false, erreur: 'abonnement invalide' }, 400, entetes);
    const cle = await cleDe(sub.endpoint);
    const avant = (await env.SUBS.get(cle, 'json')) || {};
    const fiche = {
      subscription: { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } },
      heure: HEURES.includes(Number(d.heure)) ? Number(d.heure) : (avant.heure ?? 8),
      fuseau: typeof d.fuseau === 'string' && d.fuseau.length < 64 ? d.fuseau : (avant.fuseau || 'Europe/Paris'),
      lang: typeof d.lang === 'string' ? d.lang.slice(0, 5) : (avant.lang || 'fr'),
      quotidien: d.quotidien !== false,
      cree: avant.cree || new Date().toISOString(),
      maj: new Date().toISOString(),
      dernierJour: avant.dernierJour || null,
      dernierEssai: avant.dernierEssai || 0,
    };
    await env.SUBS.put(cle, JSON.stringify(fiche));
    return json({ ok: true }, 200, entetes);
  }

  if (req.method === 'POST' && url.pathname === '/desabonnement') {
    const d = await lire();
    if (d?.endpoint) await env.SUBS.delete(await cleDe(d.endpoint));
    return json({ ok: true }, 200, entetes);
  }

  if (req.method === 'POST' && url.pathname === '/essai') {
    const d = await lire();
    if (!d?.endpoint) return json({ ok: false, erreur: 'endpoint manquant' }, 400, entetes);
    const cle = await cleDe(d.endpoint);
    const fiche = await env.SUBS.get(cle, 'json');
    if (!fiche) return json({ ok: false, erreur: 'abonnement inconnu du serveur' }, 404, entetes);
    // Un essai par minute et par abonné : le bouton ne doit pas servir à harceler.
    if (Date.now() - (fiche.dernierEssai || 0) < 60000) return json({ ok: false, erreur: 'patientez une minute entre deux essais' }, 429, entetes);
    await env.SUBS.put(cle, JSON.stringify({ ...fiche, dernierEssai: Date.now() }));
    const h = String(fiche.heure ?? 8).padStart(2, '0');
    const message = {
      title: '🔔 Notifications activées',
      body: `Chaque jour vers ${h}:00, le saint du jour arrivera ici — même application fermée.`,
      url: env.SITE_URL || 'https://sanctimaps.fr/',
      tag: 'essai',
    };
    // Un essai différé (au plus 25 s) : le temps de fermer l'application, pour
    // vérifier qu'elle est bien réveillée. La réponse part tout de suite, et
    // l'envoi se fait après, même si le téléphone a coupé la connexion.
    const delai = Math.min(25, Math.max(0, Number(d.delai) || 0));
    if (delai) {
      ctx.waitUntil(new Promise((r) => setTimeout(r, delai * 1000)).then(() => envoyerEtRanger({ cle, ...fiche }, message, env)));
      return json({ ok: true, programme: delai }, 202, entetes);
    }
    const r = await envoyerEtRanger({ cle, ...fiche }, message, env);
    return json({ ok: r.ok, status: r.status, expire: Boolean(r.expire), erreur: r.erreur }, r.ok ? 200 : 502, entetes);
  }

  if (req.method === 'POST' && url.pathname === '/envoyer') {
    if (!admin(req, env)) return json({ ok: false, erreur: 'non autorisé' }, 401, entetes);
    const d = await lire();
    if (!d?.title && !d?.body) return json({ ok: false, erreur: 'titre ou message manquant' }, 400, entetes);
    const message = {
      title: String(d.title || 'SanctiMaps').slice(0, 120),
      body: String(d.body || '').slice(0, 400),
      url: d.url ? new URL(d.url, env.SITE_URL || 'https://sanctimaps.fr/').href : (env.SITE_URL || 'https://sanctimaps.fr/'),
      tag: d.tag ? String(d.tag).slice(0, 40) : undefined,
    };
    const bilan = { abonnes: 0, envoyes: 0, expires: 0, erreurs: 0, details: [] };
    for (const entree of await tousLesAbonnes(env)) {
      bilan.abonnes += 1;
      const r = await envoyerEtRanger(entree, message, env);
      if (r.ok) bilan.envoyes += 1;
      else if (r.expire) bilan.expires += 1;
      else { bilan.erreurs += 1; if (bilan.details.length < 10) bilan.details.push(r.status || r.erreur); }
    }
    return json({ ok: true, ...bilan }, 200, entetes);
  }

  if (req.method === 'POST' && url.pathname === '/tournee') {
    if (!admin(req, env)) return json({ ok: false, erreur: 'non autorisé' }, 401, entetes);
    return json({ ok: true, ...(await tourneeDuJour(env)) }, 200, entetes);
  }

  if (req.method === 'GET' && url.pathname === '/etat') {
    if (!admin(req, env)) return json({ ok: false, erreur: 'non autorisé' }, 401, entetes);
    const tous = await tousLesAbonnes(env);
    return json({ ok: true, abonnes: tous.length, configure: Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) }, 200, entetes);
  }

  return json({ ok: false, erreur: 'introuvable' }, 404, entetes);
}

export default {
  fetch: (req, env, ctx) => repondre(req, env, ctx),
  scheduled: (event, env, ctx) => ctx.waitUntil(tourneeDuJour(env).then((b) => console.log('tournée', JSON.stringify(b)))),
};
