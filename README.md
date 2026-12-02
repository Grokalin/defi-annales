# Défi Annales

Intranet pair-à-pair des étudiants d'odontologie (DFGSO3) : connexion par code, tableau de bord,
holy graph des cours de l'UE. Les écrans corriger / évaluer / feedback arrivent dans les prochaines versions.

- Site : Next.js 15, hébergé sur Vercel
- Base de données, comptes, temps réel : Supabase

## Structure

| Dossier | Contenu |
|---|---|
| `app/(intra)/` | Pages : accueil `/`, `/connexion`, `/holygraph` (`_maquettes/` : HTML et CSS issus des maquettes) |
| `components/intra/` | Galaxie 3D, connexion par code, constellation interactive |
| `supabase/migrations/` | Structure de la base, tâche de nuit, fonctions du backoffice |
| `supabase/seed/` | Questions importées (annales UE1, QCM d'entraînement) |
| `scripts/import_questions.py` | Convertit un deck Anki ou un fichier JSON en SQL d'import |
| `tests/` | Scénario de test de la base sur PostgreSQL |

## Installation

1. **Supabase** : SQL Editor › coller `supabase/setup_complet.sql`, puis `0003_admin.sql` et `0004_pseudo_auto.sql`.
   Activer `pg_cron` (Database › Extensions) puis exécuter `supabase/migrations/0002_cron.sql`.
2. **Mails** : Authentication › Emails › configurer un SMTP (Brevo), puis coller `supabase/email_templates/code_intra.html` dans les modèles « Magic Link » et « Confirm signup ». Sans SMTP, Supabase
   n'envoie qu'aux membres de l'équipe du projet et très peu de mails par heure.
3. **Vercel** : importer le dépôt GitHub, renseigner `NEXT_PUBLIC_SUPABASE_URL` et
   `NEXT_PUBLIC_SUPABASE_ANON_KEY` (Supabase › Project Settings › API), puis déployer.
4. **Supabase › Authentication › URL Configuration** : Site URL = l'adresse Vercel,
   et ajouter `https://<adresse-vercel>/auth/callback` aux Redirect URLs.
5. **Devenir admin** : s'inscrire sur le site, puis dans SQL Editor :
   `update profiles set is_admin = true where pseudo = 'ton_pseudo';`

## Ajouter des questions

```bash
pip install zstandard
python3 scripts/import_questions.py anki  deck_annales.apkg   supabase/seed/annales_ue2.sql --ue UE2
python3 scripts/import_questions.py json  questions.json      supabase/seed/entrainement.sql
```
Coller ensuite le fichier `.sql` dans Supabase › SQL Editor. Les QCM d'entraînement arrivent en brouillon :
les valider dans `/admin`.

## Développement local

```bash
cp .env.example .env.local   # puis renseigner les deux clés
npm install
npm run dev                  # INTRA_DEMO=1 npm run dev pour voir les pages sans compte (local seulement)
```

## Fonctionnalités activables (bocal)

Le bocal coupe ou rallume chaque fonctionnalité de l'accueil depuis `/bocal` › Fonctionnalités
(table `features`, migration `0006_features.sql`). Pour qu'une coupure soit complète :

- page d'une fonctionnalité : appeler `await requireFeature('cle')` (`lib/features.ts`) en tête de page ;
- fonction SQL d'une fonctionnalité : commencer par
  `if not public.feature_enabled('cle') then raise exception 'Fonctionnalité en pause'; end if;` ;
- tâche planifiée : ajouter `where public.feature_enabled('cle')` (déjà fait pour le tirage du défi).

