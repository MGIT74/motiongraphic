# MotionGraphic Studio — application Mac

Prototype (étape 1) : le Studio en ligne (`https://studio.motiongraphic.si/studio`) dans une vraie
application Mac. Compte et projets synchronisés avec la version web.

- **Plateforme** : Mac Intel (x64), macOS 12 ou plus récent. Apple Silicon et Windows viendront ensuite.
- **Non signé** pour l'instant : au premier lancement, clic droit sur l'application → **Ouvrir**
  (ou Réglages Système → Confidentialité et sécurité → **Ouvrir quand même**).
- Les liens hors Studio s'ouvrent dans le navigateur ; les exports MP4 vont dans Téléchargements.
- `window.mgsDesktop` (preload) et le suffixe `MotionGraphicStudioDesktop/<version>` du user-agent
  permettent au Studio de savoir qu'il tourne dans l'application.

## Développement

```bash
cd desktop
npm ci
npm start                         # ouvre l'application (Studio en ligne)
MGS_STUDIO_URL=http://localhost:3000/studio npm start   # sur un Studio local
npm run dist:mac-intel            # .dmg + .zip dans dist/ (sur un Mac)
```

Le workflow `.github/workflows/desktop-mac.yml` construit le .dmg à chaque PR touchant `desktop/`
et publie une pré-version `desktop-v<version>` à chaque fusion sur `main`.

## Étapes suivantes

1. ✅ Prototype Mac Intel (Studio en ligne dans l'application).
2. Rendu local (ffmpeg intégré), 4K débloqué.
3. Serveur MCP local + extension Claude Desktop (installation en un clic).
4. Windows, Apple Silicon, mises à jour automatiques.
5. Signature (Apple Developer, certificat Windows).
