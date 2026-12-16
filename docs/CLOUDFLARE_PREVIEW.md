# MycoRadar — preview Cloudflare unique (main)

Une seule application Cloudflare Workers est prévue : `mycoradar-preview`.
Aucun Worker ni preview distinct ne doit être créé pour les pull requests.
La preview représente le **dernier commit validé et fusionné dans main**, et non le travail local ou une branche Codex non fusionnée.

## Configuration du Worker
- Repo GitHub : `canaps13/MycoRadar` ; branche déclenchante : **main uniquement**.
- Root directory Cloudflare Workers Builds : `web`.
- Build command : `npm ci && npm run build`.
- Deploy command : `npx --yes wrangler@4 deploy && node scripts/smoke-preview.mjs`.
- Wrangler config : `web/wrangler.toml` (nom imposé `mycoradar-preview`).
- Désactiver la construction des branches non-production / previews de PR.
- Sur chaque push main réussi : déployer dans le **même** Worker.
- Le contenu web est la sortie Vite `web/dist`, servie par un Worker minimal pour isoler `/api/*`.

## Limites actuelles
Cette étape ne déploie **que l'interface React statique**. L'API FastAPI et la base PostGIS ne tournent pas dans ce Worker. La route `/api/*` répond volontairement JSON 503 avec la raison `backend_not_deployed`, tant qu'une API FastAPI réelle et sécurisée n'est pas déployée. Ne pas maquiller cet état.

## Vérifications avant activation
1. Connecter la GitHub App Cloudflare au dépôt si elle ne l'est pas déjà.
2. Activer un token de build avec les seules permissions de déploiement requises.
3. Vérifier que le déclencheur a exactement `main` comme branche autorisée.
4. Lancer le premier build, consulter les logs et vérifier HTTP 200 + assets sur l'URL réelle du Worker.
5. Vérifier que les pushes sur une autre branche ne produisent aucun déploiement.

Cette configuration Git ne prouve pas à elle seule que Cloudflare est connecté ni que la publication a fonctionné.


## Déploiement initial et durcissement MR-042

Le premier build Workers Builds de `main` (commit `324831e`) a réussi le
29 octobre 2026 : Vite compilé, trois fichiers statiques uploadés, Worker
déployé. Ce succès ne prouvait pas à lui seul une vérification HTTP externe.

MR-042 ajoute `preview_urls = false` dans Wrangler ; la configuration
Workers Builds conserve `previews_enabled = false`. Le script de recette
`node scripts/smoke-preview.mjs` valide HTTP 200 pour l'accueil et ses assets,
et HTTP 503 JSON pour l'API absente. Pour activer cette vérification après
publication, configurer le *deploy command* de Workers Builds ainsi :
`npx --yes wrangler@4 deploy && node scripts/smoke-preview.mjs`.

La clé Cloudflare utilisée pour les builds porte actuellement le nom
`plume build token`. Elle doit être remplacée par un jeton MycoRadar dédié,
à privilèges minimaux, avant de révoquer quoi que ce soit côté Plume.

## Préparation de la liaison à FastAPI (MR-043)

Le proxy reste inactif tant que les deux valeurs serveur ne sont pas présentes.
Après autorisation séparée et qualification de [l'origine](DEPLOYMENT_DECISION.md),
renseigner sur le Worker existant `MYCORADAR_API_ORIGIN` (origine HTTPS exacte
du service, sous-domaine direct de `up.railway.app`, sans chemin ni slash final)
et le secret `MYCORADAR_ORIGIN_KEY` propre à l'application. Garder les deux
hors du bundle Vite. Renseigner `MYCORADAR_EXPECT_API=1` côté recette Workers
Builds pour exiger HTTP 200 sur la santé et un territoire réel au lieu du 503.
Publier exclusivement depuis main après revue. Sans autorisation, laisser ces
paramètres absents. Aucune variante de Worker par branche.

Le Worker retire le préfixe `/api`, filtre les GET, conserve les validateurs
ETag et refuse les redirections, les réponses HTML et les délais dépassés.
Seuls la santé et les catalogues publics, l'exploration et la future lecture
environnementale sont prévus. La disponibilité des routes dépend du SHA
du backend. Aucune route d'administration, de readiness ou d'occurrence.
La requête sortante est reconstruite sans cookie ni jeton client. Le serveur
n'autorise aucune lecture CORS. Pour revenir au mode déconnecté après accord,
retirer la configuration de liaison et le drapeau de recette, puis vérifier
le 503 JSON et le maintien de la carte locale.

Le 16 décembre 2026, la lecture GitHub via `gh api repos/canaps13/MycoRadar`
a indiqué `permissions.admin=true`. La lecture de `branches/main` indiquait
`protected=false`, sans contrôle requis. MR-049 reste bloquée dans l'attente
de l'accord pour modifier la protection et configurer le jeton dédié. Les
contrôles proposés sont PR conventions, Bootstrap (ubuntu-latest), Bootstrap
(windows-latest) et Compose and PostGIS. Vérifier leurs noms sur la dernière
PR et le périmètre des autorisations avant toute modification.
