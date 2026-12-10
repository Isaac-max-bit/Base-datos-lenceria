# Markethub Lencería - Backend API
# Imagen de producción de la API (Express + Supabase).
FROM node:22-alpine

ENV NODE_ENV=production

WORKDIR /app

# Instalar solo dependencias de producción usando el lockfile.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Copiar el código (el .env se excluye con .dockerignore).
COPY . .

# Ejecutar sin privilegios de root.
USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD wget -q -O - http://127.0.0.1:3000/ > /dev/null || exit 1

CMD ["node", "src/app.js"]
