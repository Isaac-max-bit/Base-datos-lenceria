
# ==========================================================
# MARKETHUB LENCERÍA
# DOCKERFILE DE PRODUCCIÓN
# Express + Supabase + Node.js
# ==========================================================

# Imagen base
FROM node:22-alpine

# Entorno de producción
ENV NODE_ENV=production

# Directorio de trabajo
WORKDIR /app


# ==========================================================
# 1. INSTALACIÓN DE DEPENDENCIAS
# ==========================================================

# Copiar archivos de dependencias
COPY package.json package-lock.json ./

# Instalar únicamente dependencias de producción
RUN npm ci --omit=dev \
    && npm cache clean --force


# ==========================================================
# 2. COPIAR CÓDIGO DEL BACKEND
# ==========================================================

# Copiar archivos del proyecto
# .dockerignore excluye archivos sensibles y locales
COPY . .


# ==========================================================
# 3. SEGURIDAD
# ==========================================================

# Ejecutar el contenedor sin privilegios de root
USER node


# ==========================================================
# 4. CONFIGURACIÓN DE RED
# ==========================================================

# Puerto predeterminado del backend
EXPOSE 3000


# ==========================================================
# 5. HEALTHCHECK
# ==========================================================

# Verificar que Express responda correctamente.
# Utiliza PORT si está definido, o 3000 como respaldo.

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD wget -q -O /dev/null "http://127.0.0.1:${PORT:-3000}/" || exit 1


# ==========================================================
# 6. INICIAR APLICACIÓN
# ==========================================================

CMD ["node", "src/app.js"]
