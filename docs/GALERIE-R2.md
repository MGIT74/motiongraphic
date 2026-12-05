# Galerie de motiongraphic.si — mise en route (Cloudflare R2)

La page d'accueil de motiongraphic.si affiche les vidéos publiées : celles de
MotionGraphic et celles que la communauté soumet (lien du post X + fichier vidéo).
Les fichiers vivent sur **Cloudflare R2** ; la liste et la modération passent par
le Studio (`/admin/galerie`).

## 1. Base de données
Exécuter `supabase/migrations/0016_showcase.sql` dans Supabase (SQL Editor).

## 2. Bucket R2
1. Cloudflare → **R2** → *Create bucket* : `motiongraphic-galerie` (emplacement automatique).
2. Bucket → **Settings → Public access → Custom domain** : `media.motiongraphic.si`
   (le domaine doit être sur Cloudflare ; sinon activer l'URL `r2.dev`, à éviter en production).
3. Bucket → **Settings → CORS policy** :
   ```json
   [
     {
       "AllowedOrigins": ["https://motiongraphic.si", "https://www.motiongraphic.si", "https://studio.motiongraphic.si"],
       "AllowedMethods": ["PUT", "GET", "HEAD"],
       "AllowedHeaders": ["content-type"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```
4. R2 → **Manage API tokens → Create API token** : permission *Object Read & Write*,
   limitée au bucket `motiongraphic-galerie`. Noter l'*Access Key ID*, le *Secret Access Key*
   et l'*Account ID* (32 caractères).

## 3. Variables XCloud (site studio.motiongraphic.si)
```
R2_ACCOUNT_ID=…
R2_ACCESS_KEY_ID=…
R2_SECRET_ACCESS_KEY=…
R2_BUCKET=motiongraphic-galerie
R2_PUBLIC_URL=https://media.motiongraphic.si
```
Puis redéployer.

## Fonctionnement
- `POST /api/showcase/submit` (depuis motiongraphic.si uniquement) : valide le lien X,
  limite 5 envois/heure et 10/jour par visiteur, renvoie une URL signée (15 min).
- Le navigateur envoie la vidéo **directement à R2** (`showcase/pending/<id>.mp4`).
- `POST /api/showcase/complete` : vérifie taille (≤ 25 Mo) et type, passe la soumission « à valider ».
- `/admin/galerie` : aperçu, lien du post, **Publier** (copie vers `showcase/<id>.mp4`),
  Refuser, Retirer, Épingler, Supprimer ; ajout direct des vidéos MotionGraphic.
- `GET /api/showcase` : vidéos publiées (cache 60 s), lue par la page d'accueil.

Coût : stockage 0,015 $/Go/mois au-delà de 10 Go gratuits, **aucun frais de sortie**
(la lecture des vidéos par les visiteurs n'est pas facturée en bande passante).
