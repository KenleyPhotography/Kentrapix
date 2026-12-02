# Migrations (PostgreSQL / Supabase)

Pour modifier la structure de la base **en service** (ajouter une colonne, un index…),
ne modifiez pas les tables à la main : créez un fichier ici.

- Nom : `NNN_description.sql`, numéroté dans l'ordre. Commencez à `010_` (001 à 009 étaient les anciennes
  migrations MySQL, déjà incluses dans `../schema.sql`).
- Contenu : les `ALTER TABLE …` / `CREATE …` nécessaires, écrits pour être relancés sans erreur
  (`ADD COLUMN IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`…).
- Appliquer : `npm run db:init`. Chaque fichier n'est exécuté qu'une fois, dans une transaction
  (la liste est gardée dans la table `schema_migrations`).
- Reportez aussi le changement dans `../schema.sql` pour les nouvelles installations.
- Avant une migration en production : sauvegarde depuis Supabase (Database > Backups) ou `pg_dump`.

La migration `078_testimonial_consent_moderation.sql` ajoute le consentement explicite et
les statuts de modération aux avis existants, sans les supprimer. Les avis auparavant
publics sont masqués jusqu'à ce que leur auteur renouvelle son consentement et que le
propriétaire les approuve à nouveau.

La migration `079_photographer_card_photo.sql` conserve séparément la version 16:9 des
cartes photographes et la source complète utilisée pour de futurs recadrages.
