# Rendu MP4 sur AWS Lambda

Chaque export MP4 du Studio tourne sur sa propre machine AWS Lambda. Le Studio prépare la tâche,
la fonction ouvre la page de rendu dans Chromium, capture chaque image, encode avec ffmpeg,
dépose le MP4 et signale sa progression. Plusieurs exports tournent en parallèle, sans charger
le serveur du Studio. Tant que Lambda n'est pas configuré, le Studio rend sur son propre serveur
comme avant.

La fonction ne contient **aucun secret**. Chaque tâche n'apporte que des liens signés et limités
dans le temps : page de rendu, musique, dépôt du MP4 et progression.

## Mise en place (une seule fois)

Région : `eu-north-1` (Stockholm). Le plan gratuit « projets » d'AWS n'autorise que la région choisie à la création du compte, plus us-east-1 et us-west-2 ; Paris (`eu-west-3`) y est refusé. Les étapes 2 et 4 créent des clés d'accès. Garde-les
pour toi : elles se collent uniquement dans GitHub (étape 3) et dans XCloud (étape 5).

### 1. Compte AWS et alerte de budget
1. Crée un compte sur <https://aws.amazon.com> (carte bancaire requise).
2. Dans **Billing → Budgets**, crée un budget mensuel (par exemple 20 $) avec une alerte par e-mail.

### 2. Utilisateur de déploiement (pour GitHub)
**IAM → Users → Create user**, par exemple `github-render-deploy`, sans accès à la console.
**Add permissions → Create inline policy → JSON** :

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": "ecr:GetAuthorizationToken", "Resource": "*" },
    {
      "Effect": "Allow",
      "Action": [
        "ecr:CreateRepository", "ecr:DescribeRepositories", "ecr:PutLifecyclePolicy",
        "ecr:BatchCheckLayerAvailability", "ecr:InitiateLayerUpload", "ecr:UploadLayerPart",
        "ecr:CompleteLayerUpload", "ecr:PutImage", "ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer",
        "ecr:PutImageScanningConfiguration", "ecr:SetRepositoryPolicy", "ecr:GetRepositoryPolicy"
      ],
      "Resource": "arn:aws:ecr:*:*:repository/motiongraphic-render"
    },
    {
      "Effect": "Allow",
      "Action": [
        "lambda:GetFunction", "lambda:GetFunctionConfiguration", "lambda:CreateFunction",
        "lambda:UpdateFunctionCode", "lambda:UpdateFunctionConfiguration",
        "lambda:PutFunctionEventInvokeConfig", "lambda:InvokeFunction"
      ],
      "Resource": "arn:aws:lambda:*:*:function:motiongraphic-render"
    },
    {
      "Effect": "Allow",
      "Action": ["iam:GetRole", "iam:CreateRole", "iam:AttachRolePolicy", "iam:PassRole"],
      "Resource": "arn:aws:iam::*:role/motiongraphic-render-lambda"
    }
  ]
}
```

Ensuite, onglet **Security credentials → Create access key** (« Application running outside AWS »).

### 3. Déployer la fonction depuis GitHub
1. Dépôt `MGIT74/motiongraphic` → **Settings → Secrets and variables → Actions → New repository secret** :
   `AWS_ACCESS_KEY_ID` et `AWS_SECRET_ACCESS_KEY`, avec les clés de l'étape 2.
2. Onglet **Actions → Rendu AWS Lambda → Run workflow**. Les valeurs proposées (Stockholm `eu-north-1`,
   `motiongraphic-render`, 3008 Mo, le maximum des nouveaux comptes AWS) conviennent.
3. Le workflow construit l'image, crée la fonction, puis la teste. Il se termine par « Fonction prête ».
   Relance-le après chaque changement du dossier `render-lambda/`.

### 4. Utilisateur d'appel (pour le Studio)
**IAM → Users → Create user**, par exemple `studio-render-invoke`, avec cette seule permission.
Remplace `ACCOUNT_ID` par le numéro de compte affiché en haut à droite de la console :

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": "lambda:InvokeFunction",
      "Resource": "arn:aws:lambda:eu-north-1:ACCOUNT_ID:function:motiongraphic-render"
    }
  ]
}
```

Crée ensuite une clé d'accès pour cet utilisateur.

### 5. Variables du Studio (XCloud)
Ajoute ces variables au site `studio.motiongraphic.si`, puis redéploie :

| Variable | Valeur |
|---|---|
| `RENDER_LAMBDA_FUNCTION` | `motiongraphic-render` |
| `RENDER_LAMBDA_REGION` | `eu-north-1` |
| `RENDER_AWS_ACCESS_KEY_ID` | clé de l'étape 4 |
| `RENDER_AWS_SECRET_ACCESS_KEY` | secret de l'étape 4 |
| `RENDER_PUBLIC_URL` | `https://studio.motiongraphic.si` |

Pour revenir au rendu sur le serveur, retire `RENDER_LAMBDA_FUNCTION` et redéploie.

## Coût
Lambda est facturé à la milliseconde, selon la mémoire réservée. La fonction tourne avec 3008 Mo
pendant la durée de chaque export, puis s'arrête. Rien n'est facturé entre deux exports. L'image
est stockée dans ECR (environ 0,10 $/Go/mois, 5 versions gardées). Les rendus échoués ne sont
jamais relancés automatiquement.

## Test local
```bash
cd render-lambda && npm ci
CHROMIUM_PATH=/chemin/vers/chrome node -e "import('./index.mjs').then(m => m.handler(tache))"
```
Côté Studio, `RENDER_LAMBDA_ENDPOINT=http://127.0.0.1:9100/invoke` envoie les tâches à un serveur
local à la place d'AWS.
