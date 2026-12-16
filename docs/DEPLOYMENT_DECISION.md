# Décision d'hébergement à préparer — API MycoRadar

Statut : **ADR ouverte, choix de fournisseur non effectué**. Ce document établit des critères d'acceptation, pas une autorisation de provisioning ni un devis.

## Composants et séparation
- **Un seul Worker public `mycoradar-preview`** pour React/Vite, déployé uniquement depuis `main`. Pas de Worker de PR.
- Le Worker ne peut pas exécuter tel quel le service FastAPI/PostGIS/les jobs Python lourds. Tant qu'aucun backend réel n'est déployé, `/api/*` retourne JSON 503, sans réponse SPA trompeuse.
- **API FastAPI** : service Python 3.12+ sur hôte conteneurisé/ASGI capable de garder des connexions réseau sécurisées vers la base ; limit/rate, authentification admin, validation bbox, CORS et tests de disponibilité.
- **PostGIS** : base managée compatible extension ou hôte isolé avec sauvegardes testées, migration contrôlée Alembic, compte SQL à privilèges minimaux et connexions TLS ; pas de base publique sans contrôle d'accès.
- **Imports/ML** : jobs batch séparés des requêtes HTTP et du Worker public ; coûts/quotas et idempotence.
- **R2 / stockage objet** : seulement si un produit volumineux le nécessite et si sa licence autorise le cache ; ne pas créer de stockage avant besoin mesuré.

## Critères de sélection
1. Évaluer l'hébergement avec trois scénarios : développement local sans dépenses cloud ; pilote hébergé à faible volume ; extension régionale. Chiffrer au minimum CPU, RAM, temps de calcul, requêtes, stockage, sauvegardes, trafic sortant et coûts incompressibles avec devis actualisé.
2. Comparer une API conteneur + base managée et une API + base autohébergées sur fiabilité, administration, sauvegarde, sécurité, migration, RGPD et capacité à traiter PostGIS.
3. Tester la chaîne de bout en bout sur données non sensibles : `/health`, `/ready`, requête de territoire bornée, état sans prédiction ; HTTPS, secret côté serveur, aucune clé fournisseur au navigateur.
4. Définir les invariants de mise en service : rollback, migrations avant déploiement, état `stale`, alertes, test restauration, logs non sensibles, plafonds de budget et circuit d'approbation.
5. En cas de fournisseur non retenu ou API absente, la preview demeure frontend-only et l'indisponibilité est affichée clairement.

## Décision
MR-043 **n'effectue aucun choix ni déploiement** de FastAPI ou PostGIS. Le choix final et son coût nécessitent la comparaison documentée et une autorisation de provisioning distincte.

## Comparatif du 16 décembre 2026

Hypothèses en USD par mois de 30 jours, hors taxes, support et exploitation humaine.
Les exemples simulent une charge et n'autorisent aucune dépense. Budget autorisé
actuellement **0 USD**. Refaire le calcul avant commande et mesurer la charge
sur un lot non sensible avant tout changement de plan.

| Élément | Coût et contrainte à vérifier avant mise en service |
| --- | --- |
| [Railway](https://docs.railway.com/pricing/plans) | Free 1 vCPU et 0,5 Go de RAM, 5 USD d'usage/mois, [veille après 5 à 10 min sans trafic sortant](https://docs.railway.com/pricing/free-plan). Hobby personnel 5 USD minimum, Pro 20 USD, déduits de l'usage. RAM 10 USD/Go-mois, vCPU 20 USD/mois, sortie 0,05 USD/Go, volume 0,15 USD/Go-mois. |
| [Neon](https://neon.com/pricing) | Free 100 CU-h/mois, 1 Go de base et 5 Go sortants par projet. Veille après 5 min, historique limité à 6 h ou 1 Go de changements. Sur Launch, 0,106 USD/CU-h, 0,35 USD/Go-mois, 500 Go sortants inclus puis 0,09 USD/Go. Historique jusqu'à 7 jours à 0,20 USD/Go-mois de changements et snapshots à 0,09 USD/Go-mois. [PostGIS disponible](https://neon.com/docs/extensions/postgis). |
| [Cloudflare Workers](https://developers.cloudflare.com/workers/platform/pricing/) | Free 100 000 appels/jour, 10 ms CPU/appel. Standard minimum 5 USD/mois pour le compte, 10 M d'appels et 30 M de ms CPU inclus. Vérifier la consommation totale du compte sans modifier Plume. |

- **Local** — Compose existant, aucun coût cloud. Les ressources et la durée
  des jobs dépendent de la machine. Ne jamais exposer ces ports à Internet.
- **Pilote personnel** — 20 000 requêtes/mois, 10 Go sortants API, 0,25 Go
  de RAM et 0,05 vCPU moyens en continu, job de 2 h/mois à 1 vCPU et 1 Go.
  Usage Railway 4,08 USD, minimum Hobby 5 USD. Neon Launch à 0,25 CU
  pendant 4 h/jour, 2 Go de base, 1 Go de changements conservés, 2 Go de
  snapshots et 3 Go sortants coûte 4,26 USD. Total indicatif **9,26 USD**
  si le Worker reste dans le quota gratuit. La taille de base supposée
  exclut Neon Free. Un contrôle SQL permanent à 0,25 CU dépasserait
  déjà les 100 CU-h gratuites avec 180 CU-h/mois.
- **Régional** — 2 M d'appels/mois, 200 Go sortants API, 1 Go de RAM et
  0,25 vCPU moyens, job 30 h/mois à 1 vCPU et 2 Go. Railway Pro 26,67 USD,
  Neon Launch 1 000 CU-h, 50 Go de base, 5 Go de changements, 50 Go de
  snapshots et 200 Go sortants pour 129 USD. Worker Standard à 5 USD
  si CPU moyen ≤ 15 ms. Total **160,67 USD** avant stockage de sauvegarde
  indépendant, trafic excédentaire, multi-région et éventuel passage à Scale.
- **Autogestion** — à titre de comparaison sur la même grille Railway,
  ajouter à l'API pilote un conteneur PostGIS (1 Go, 0,10 vCPU, volume
  de 4 Go) représente 12,60 USD/mois soit 16,68 USD avec l'API et son job,
  hors sauvegardes. Une VM existante peut réduire les frais directs.
  Correctifs, réplication, restauration et astreinte reviennent à l'équipe.
  Le réseau privé limite l'exposition. Une panne de l'hôte commun affecte
  l'API et la base. La base managée réduit cette charge, avec deux
  sous-traitants, trafic interservices et double démarrage à froid.

## Procédure de qualification hors production

Avant tout hébergement, valider le plafond de coût, les alertes et l'arrêt des
jobs à l'approche du quota, le contrat de chaque sous-traitant, la région UE,
la rétention des journaux, les droits de transfert des données et la restauration.
Un besoin de réseau privé ou de filtrage IP impose de réexaminer l'offre Neon.
Ne transmettre aucune occurrence privée ou position utilisateur à un service
tant que les autorisations et les protections ne sont pas validées.

1. À partir du SHA approuvé, construire `docker build -f infra/api.Dockerfile .`.
   [Railway](https://docs.railway.com/builds/dockerfiles) accepte la racine
   du dépôt et `RAILWAY_DOCKERFILE_PATH=/infra/api.Dockerfile`. Conserver
   le CMD de l'image, le compte non root et le `PORT` injecté. Ne jamais
   reprendre le démarrage Vite ou la commande API locale de Compose en ligne.
2. Pour l'API et la migration, fournir séparément `MYCORADAR_HOSTED=true`,
   `PGHOST` DNS direct, `PGPORT=5432`, `PGUSER`, `PGDATABASE`, `PGPASSWORD`
   depuis un coffre. [TLS verify-full et CA système](https://neon.com/docs/connect/connect-securely)
   sont imposés en mode hébergé. Avant la bascule, lancer une seule fois
   `alembic -c alembic.ini upgrade head` avec le compte de migration capable
   d'activer PostGIS. Vérifier la révision. Le compte HTTP n'a besoin que de
   CONNECT, USAGE du schéma, lecture de la révision, fonction PostGIS et des
   futures vues publiques admises. Ne lui accorder aucun accès aux occurrences.
   Les jobs Python auront un autre rôle et un processus séparé.
3. Définir côté API uniquement en plus des paramètres PG une clé aléatoire
   dédiée `MYCORADAR_ORIGIN_KEY` de 32 octets en hexadécimal minuscule.
   Elle sera partagée avec le seul Worker et reste indépendante de tout token
   de déploiement. Aucun exemple de clé à réutiliser. Le processus refuse de
   servir sans clé valide, PostGIS et révision courante. Pool SQLAlchemy
   de deux connexions par processus, aucun dépassement, délais de 3 s pour
   connexion, attente du pool et requête. Prévoir le chevauchement de versions.
4. Utiliser [la sonde de démarrage](https://docs.railway.com/deployments/healthchecks)
   `GET /health`. Elle ne surveille pas la base après lancement. Vérifier
   `GET /ready` avec authentification Bearer via un contrôle serveur privé,
   en tenant compte du réveil et de la facturation. Alerter sur 503 répétés,
   erreurs 5xx, saturation et âge des sources. Les logs JSON applicatifs
   portent le modèle de route, le statut et le temps de réponse sans URL brute.
   Vérifier séparément les journaux du fournisseur. Configurer une limite de
   requêtes à l'entrée avant ouverture, en complément des 64 accès simultanés
   bornés par Uvicorn. Consultez la [recette Worker](CLOUDFLARE_PREVIEW.md).
5. Sauvegarder avant migration et périodiquement. Sur hôte isolé, avec les
   paramètres PG sécurisés et un répertoire privé chiffré, exécuter
   `pg_dump -Fc -f "$ARCHIVE" "$SOURCE_DB"`. Stocker hors du service avec
   intégrité vérifiée et rétention approuvée. Pour un exercice, préparer
   une **nouvelle base vide** compatible, puis exécuter
   `pg_restore --exit-on-error --no-owner --no-acl -d "$RESTORE_DB" "$ARCHIVE"`.
   Réappliquer les droits minimaux, vérifier PostGIS, révision, volumes,
   empreintes, confidentialité et recette HTTP. Mesurer perte et délai possibles.
   Éviter tout remplacement en place et tout downgrade destructif.
6. Si un contrôle échoue, suspendre la bascule et les jobs. Revenir au
   dernier SHA approuvé compatible avec la révision SQL. En cas de divergence
   restaurer séparément à la révision attendue, puis demander l'autorisation
   de basculer. Garder les anciennes données. En attendant, conserver le 503.
