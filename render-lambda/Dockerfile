# Image de la fonction AWS Lambda de rendu MotionGraphic (Node.js 22, Amazon Linux 2023).
FROM public.ecr.aws/lambda/nodejs:22

COPY package.json package-lock.json ${LAMBDA_TASK_ROOT}/
RUN cd ${LAMBDA_TASK_ROOT} && npm ci --omit=dev && npm cache clean --force

# Polices de base pour le texte sans police web (accents, symboles).
RUN (dnf install -y fontconfig dejavu-sans-fonts google-noto-sans-fonts || dnf install -y fontconfig dejavu-sans-fonts) && dnf clean all

COPY index.mjs ${LAMBDA_TASK_ROOT}/

CMD ["index.handler"]
