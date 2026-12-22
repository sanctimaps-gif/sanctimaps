# Le serveur des notifications Push

SanctiMaps est un site statique (GitHub Pages) : il ne peut pas, seul, réveiller
un téléphone dont l'application est fermée. Ce dossier contient le petit serveur
qui le fait : un **Cloudflare Worker** (gratuit jusqu'à 100 000 requêtes par
jour), qui

- garde les abonnements Push des téléphones (espace KV) ;
- envoie le **saint du jour** chaque jour, à l'heure choisie par chacun
  (tâche planifiée, chaque heure) ;
- envoie **une notification à tous** quand vous le décidez (atelier GitHub
  « Envoyer une notification », ou `tools/envoyer-notification.mjs`) ;
- efface les abonnements que le service Push déclare expirés (404, 410).

Les messages sont chiffrés (RFC 8291) et signés avec vos clés VAPID (RFC 8292),
sans aucune dépendance : `worker.js` est le seul fichier déployé.

## Mise en place (une fois, environ 15 minutes)

Il faut un ordinateur avec Node.js 18 ou plus récent, et un compte Cloudflare
gratuit (https://dash.cloudflare.com/sign-up).

1. **Fabriquer les clés VAPID** (à la racine du dépôt) :

   ```sh
   node tools/vapid-cles.mjs
   ```

   Il affiche une clé publique, une clé privée et un mot de passe
   d'administration. Gardez-les en lieu sûr ; la clé privée et le mot de passe
   ne doivent jamais être publiés ni versés au dépôt.

2. **Se connecter à Cloudflare et créer l'espace des abonnements** :

   ```sh
   cd serveur-push
   npx wrangler login
   npx wrangler kv namespace create SUBS
   ```

   Recopiez l'`id` affiché dans `wrangler.toml`, à la place de
   `REMPLACER_PAR_L_ID_DU_KV`.

3. **Déposer les secrets** (chaque commande demande la valeur) :

   ```sh
   npx wrangler secret put VAPID_PUBLIC_KEY    # la clé publique de l'étape 1
   npx wrangler secret put VAPID_PRIVATE_KEY   # la clé privée
   npx wrangler secret put ADMIN_TOKEN         # le mot de passe d'administration
   ```

4. **Déployer** :

   ```sh
   npx wrangler deploy
   ```

   Il affiche l'adresse du serveur, du genre
   `https://sanctimaps-push.<votre-compte>.workers.dev`. Vérifiez-la :
   `https://…workers.dev/cle` doit afficher votre clé publique.

5. **Dire au site où est le serveur** : dans `push-config.json`, à la racine
   du dépôt, mettez l'adresse et la clé publique (rien de secret), puis
   publiez :

   ```json
   { "api": "https://sanctimaps-push.<votre-compte>.workers.dev",
     "vapidPublicKey": "<la clé publique de l'étape 1>" }
   ```

6. **Pour envoyer depuis GitHub** (facultatif) : dans le dépôt, Settings →
   Secrets and variables → Actions, créez `PUSH_API_URL` (l'adresse du
   serveur) et `PUSH_ADMIN_TOKEN` (le mot de passe). L'atelier « Envoyer une
   notification » de l'onglet Actions envoie alors un message à tous les
   abonnés — aussi depuis l'application GitHub du téléphone.

Si vous servez le site sous une autre adresse que `sanctimaps.fr`, ajoutez-la à
`ALLOWED_ORIGINS` dans `wrangler.toml` et redéployez.

## Envoyer une notification

- Depuis GitHub : onglet **Actions** → **Envoyer une notification** → **Run
  workflow** (titre, texte, page à ouvrir au toucher).
- Depuis un ordinateur :

  ```sh
  PUSH_API_URL=https://sanctimaps-push.<compte>.workers.dev PUSH_ADMIN_TOKEN=… \
    node tools/envoyer-notification.mjs "Joyeux Noël" "Les saints du 25 décembre" calendrier/25-decembre/
  ```

  Sans titre ni texte, l'outil affiche le nombre d'abonnés.

Le saint du jour, lui, part tout seul chaque jour à l'heure choisie dans
l'application (Paramètres → Rappel quotidien).

## Routes

| Route | Qui | Rôle |
|---|---|---|
| `GET /cle` | tous | la clé publique VAPID |
| `POST /abonnement` | l'application | enregistre ou met à jour un abonnement (`subscription`, `heure`, `fuseau`, `lang`) |
| `POST /desabonnement` | l'application | efface un abonnement (`endpoint`) |
| `POST /essai` | l'application | notification d'essai à ce seul téléphone (une par minute ; `delai` jusqu'à 25 s) |
| `POST /envoyer` | administrateur | notification à tous (`title`, `body`, `url`) |
| `POST /tournee` | administrateur | lance la tournée du saint du jour tout de suite |
| `GET /etat` | administrateur | nombre d'abonnés, clés présentes |

Les routes d'administration demandent l'en-tête
`Authorization: Bearer <ADMIN_TOKEN>`. Les abonnements ne sont acceptés que
s'ils pointent vers un service Push connu (Apple, Google, Mozilla, Microsoft).

## Vérifier

```sh
node serveur-push/test.mjs
```

Vérifie, sans réseau : le chiffrement (déchiffré par une implémentation
indépendante, comme sur le téléphone), la signature VAPID, les routes, les
abonnements expirés effacés et la tournée quotidienne.
