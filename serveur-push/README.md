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

## Mise en place — sans ordinateur (environ 10 minutes)

Tout se fait depuis un navigateur, même sur le téléphone : un atelier GitHub
déploie le serveur, fabrique les clés VAPID et branche le site.

1. **Créer un compte Cloudflare** gratuit : https://dash.cloudflare.com/sign-up
   Puis ouvrez **Workers & Pages** une fois : Cloudflare vous fait choisir votre
   sous-domaine `….workers.dev` (n'importe lequel).

2. **Noter l'identifiant du compte** : dans le tableau de bord Cloudflare, menu
   à trois points à côté du nom du compte → **Copy account ID** (ou dans
   Workers & Pages, colonne de droite « Account ID »).

3. **Créer un jeton d'API** : https://dash.cloudflare.com/profile/api-tokens →
   **Create Token** → modèle **Edit Cloudflare Workers** → **Use template** →
   en bas, **Continue to summary** → **Create Token**. Copiez le jeton (il n'est
   montré qu'une fois).

4. **Déposer trois secrets dans GitHub** : dépôt `sanctimaps` → **Settings** →
   **Secrets and variables** → **Actions** → **New repository secret** :

   | Nom | Valeur |
   |---|---|
   | `CLOUDFLARE_API_TOKEN` | le jeton de l'étape 3 |
   | `CLOUDFLARE_ACCOUNT_ID` | l'identifiant de l'étape 2 |
   | `PUSH_ADMIN_TOKEN` | un mot de passe de votre choix (long), pour envoyer à tous |

5. **Lancer l'installation** : onglet **Actions** → **Installer les
   notifications** → **Run workflow**. En deux ou trois minutes, il crée
   l'espace des abonnements, déploie le serveur, fabrique et dépose les clés
   VAPID (la clé privée ne quitte jamais Cloudflare), vérifie que le serveur
   répond, puis écrit son adresse et la clé publique dans `push-config.json` et
   republie le site.

6. **Sur l'iPhone** : attendez quelques minutes que le site soit republié,
   puis voir « Tester sur iPhone » plus bas.

Relancer l'atelier garde les clés : les téléphones restent abonnés. Relancez-le
après toute modification de `worker.js`.

## Mise en place à la main (ordinateur, pour qui préfère)

Il faut Node.js 18 ou plus récent.

1. `node tools/vapid-cles.mjs` : clé publique, clé privée, mot de passe.
2. `cd serveur-push && npx wrangler login && npx wrangler kv namespace create SUBS`,
   puis recopier l'`id` affiché dans `wrangler.toml`.
3. `npx wrangler deploy`, puis `npx wrangler secret put` pour
   `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` et `ADMIN_TOKEN`.
4. Mettre l'adresse du serveur et la clé publique dans `push-config.json`, et
   publier.

Si vous servez le site sous une autre adresse que `sanctimaps.fr`, ajoutez-la à
`ALLOWED_ORIGINS` dans `wrangler.toml` et redéployez.

## Tester sur iPhone (iOS 16.4 ou plus récent)

1. Dans **Safari**, ouvrez sanctimaps.fr → bouton de partage → **Sur l'écran
   d'accueil**. (Une application déjà posée avant la configuration : supprimez
   son icône et reposez-la, pour qu'elle prenne la nouvelle version.)
2. Ouvrez SanctiMaps **depuis son icône** (dans Safari, rien n'arrive).
3. Paramètres → Rappel quotidien → **Notifications sur ce téléphone** : cochez,
   puis acceptez la demande d'iOS.
4. **Envoyer une notification d'essai** : elle arrive en quelques secondes.
5. **Essai dans 10 s**, puis fermez l'application (balayez-la vers le haut
   dans le sélecteur d'apps) : la notification arrive quand même.
6. Le lendemain, le saint du jour arrive tout seul à l'heure choisie.

Si rien n'arrive : Réglages de l'iPhone → Notifications → SanctiMaps doit être
autorisé ; le mode Concentration ne doit pas bloquer SanctiMaps ; et l'adresse
`https://…workers.dev/etat` (avec le mot de passe, via l'atelier « Envoyer une
notification » qui l'affiche) doit compter au moins un abonné.

## Envoyer une notification

- Depuis GitHub : onglet **Actions** → **Envoyer une notification** → **Run
  workflow** (titre, texte, page à ouvrir au toucher). Le journal de l'atelier
  donne le nombre d'abonnés et le bilan de l'envoi.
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
