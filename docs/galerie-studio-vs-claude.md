# Galerie motiongraphic.si : « Studio + Claude » vs « Claude seul »

Note pour le site public (dépôt `MGIT74/motiongraphic-web`, zone ChatGPT). Côté Studio, tout est en place (PR « Galerie : Studio + Claude vs Claude seul »).
Décision du propriétaire du 9 déc. 2026 : mettre en avant ce qui est fait avec le Studio + Claude, laisser publier ce qui est fait avec Claude seul, et **montrer la différence**.

## Ce que renvoie l'API

`GET https://studio.motiongraphic.si/api/showcase` renvoie de nouveaux champs pour chaque vidéo (après la migration 0019) :

| Champ | Valeurs | Usage sur le site |
|---|---|---|
| `made_with` | `"studio"` \| `"claude"` | Badge **« Studio + Claude »** (bleu #007AFF) ou **« Claude seul »** (gris). |
| `post_platform` | `x`, `instagram`, `linkedin`, `tiktok`, `youtube`, `behance`, `dribbble`, `threads`, `bluesky` ou `null` | Icône du réseau sur le lien du post. |
| `author_name` | texte ou `null` | Nom affiché (sinon `@author_handle`). |
| `compare_with` | id d'une autre vidéo ou `null` | Comparaison « même prompt, deux résultats ». Le lien n'est posé que sur une des deux vidéos : chercher dans les deux sens. |
| `remix_allowed` | booléen | Réservé au futur bouton « Utiliser ce modèle » : ne rien afficher pour l'instant. |

Une vidéo `made_with = "studio"` publiée depuis le Studio vient de notre propre export : le badge est fiable. Le formulaire public ne peut pas l'obtenir, il crée toujours `"claude"`.

## Affichage demandé

1. **Mise en avant du Studio.** Les vidéos `studio` passent en tête et en plus grand. Filtres : « Tout · Studio + Claude · Claude seul ».
2. **Bloc « Même prompt, deux résultats »** en haut de la galerie, pour chaque paire `compare_with` publiée :
   - le prompt (`prompt_text` de l'une ou l'autre vidéo) au-dessus ;
   - à gauche « Claude seul », à droite « Studio + Claude », lues en même temps ;
   - sous la colonne Studio, uniquement des différences réelles : calques modifiables après génération, timeline, sons, kit de marque, export MP4 Full HD en 30 ou 60 i/s. Sous la colonne Claude seul : animation en code, à filmer à l'écran, retouches en re-promptant. **Aucun chiffre ni témoignage inventé** (règle de contenu).
   - un bouton « Essayer le Studio » vers https://studio.motiongraphic.si.
3. **Formulaire public « Soumettre une vidéo » (Claude seul)** :
   - le lien du post accepte maintenant X, Instagram, LinkedIn, TikTok, YouTube, Behance, Dribbble, Threads et Bluesky. Envoyer `post_url` tel quel, plus `handle` (facultatif) quand le lien ne contient pas le pseudo (Instagram, LinkedIn, YouTube…) ;
   - les messages d'erreur viennent de l'API, en français ;
   - ajouter le texte : « Fait avec le Studio ? Publiez directement depuis le Studio après l'export, avec le badge Studio + Claude. »
4. **Hashtag commun** à proposer : `#MadeWithMotionGraphic`.

## Côté Studio (déjà livré)

- Bouton **« Publier »** à côté de « Télécharger le MP4 » après un export, qui ouvre une fenêtre avec : titre, prompt, nom affiché, lien du post (facultatif), accord de diffusion (obligatoire) et accord « Utiliser ce modèle » (facultatif).
- La vidéo est copiée du stockage des exports vers R2, puis passe en modération dans `/admin/galerie`. Limite : 10 publications par jour et par compte.
- Admin : badges, choix « Studio + Claude / Claude seul », sélection de la vidéo de comparaison.

---

# Inscription à la bêta (entreprises SaaS) — décision du 10 déc. 2026

La bêta est **sur invitation**, réservée d'abord aux entreprises SaaS. Le paiement (Whop, crédits d'export) viendra plus tard.

## API (Studio)

`POST https://studio.motiongraphic.si/api/beta/request` (CORS motiongraphic.si), en JSON :

| Champ | Obligatoire | Notes |
|---|---|---|
| `email` | oui | email professionnel conseillé (les adresses personnelles sont signalées dans l'admin) |
| `company` | oui | nom de l'entreprise (120 caractères au plus) |
| `name`, `role` | non | nom et poste |
| `website` | non | `https` ajouté si absent |
| `team_size` | non | `"1"`, `"2-10"`, `"11-50"`, `"51-200"`, `"200+"` |
| `use_case` | non | besoin en vidéo (2 000 caractères au plus) |
| `source` | non | comment la personne a connu MotionGraphic |
| `company_url` | — | **champ piège anti-robot** : champ texte caché (`display:none`, `tabindex="-1"`, `autocomplete="off"`), toujours vide pour un humain |

Réponses :
- `201 { ok: true }` : la demande est enregistrée. La réponse est identique pour un email nouveau, déjà en attente ou déjà invité.
- `400 { ok: false, error }` : le message d'erreur est en français, à afficher tel quel.
- `429` : trop de demandes depuis ce visiteur.
- `503` : les inscriptions ne sont pas encore ouvertes (migration non appliquée).

## Côté site

- Bouton **« Rejoindre la bêta »** dans l'en-tête et dans le hero, qui ouvre un formulaire avec les champs ci-dessus.
- Texte indicatif : « Bêta privée pour les entreprises SaaS. Nous vous écrivons quand votre accès est prêt. »
- Après l'envoi : « Merci ! Votre demande est bien reçue. Nous vous envoyons votre invitation par email dès qu'une place se libère. »

## Admin

La page `/admin/beta` (« Demandes de bêta ») propose « Inviter », « Refuser » et « Remettre à traiter ». « Inviter » envoie l'email d'invitation du système de comptes existant.
