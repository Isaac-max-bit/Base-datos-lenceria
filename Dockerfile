
# ==========================================================
# MARKETHUB LENCERÍA
# DOCKERFILE DE PRODUCCIÓN
# Express + Supabase + Node.js
# ==========================================================

FROM node:22-alpine

# Entorno de producción
ENV NODE_ENV=production

# Directorio de trabajo
WORKDIR /app

# Instalar únicamente dependencias de producción
COPY package.json package-lock.json ./

RUN npm ci --omit=dev && npm cache clean --force

# Copiar el código del backend
# El archivo .env debe estar excluido mediante .dockerignore
COPY . .

# Ejecutar el contenedor sin privilegios de root
USER node

# Puerto predeterminado de la aplicación
EXPOSE 3000

# Comprobar que el servidor esté funcionando
# Utiliza PORT si está definido, o 3000 como respaldo
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD-SHELL wget -q -O - "http://127.0.0.1:${PORT:-3000}/" > /dev/null || exit 1

# Iniciar el backend
CMD ["node", "src/app.js"]
