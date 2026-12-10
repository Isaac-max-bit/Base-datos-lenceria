# Markethub Lencería — Backend API

Backend de la tienda **Markethub Lencería**. Expone una API REST para la tienda, el panel de administración y el asistente de negocios con IA.

Construido con **Node.js**, **Express** y **Supabase** (PostgreSQL). Incluye autenticación con JWT, control de roles, carga de imágenes, descuentos, pedidos, métricas del negocio y un asistente que responde con datos reales de la tienda.

## Características

- Registro e inicio de sesión con contraseñas encriptadas.
- Roles de **administrador**, **vendedor** y **cliente**.
- Catálogo de productos, categorías, variantes, tallas, colores e imágenes.
- Carrito, pedidos, descuentos y cálculo de costos y márgenes.
- Dashboard con ventas, inventario y productos estancados.
- Configuración de la tienda y guía de tono de marca.
- **Asistente de negocios con IA**:
  - Responde en lenguaje natural sobre ventas, inventario, mercado y competencia.
  - Consulta la base de datos mediante herramientas seguras (el modelo nunca ejecuta SQL).
  - Busca en la web cuando la pregunta lo requiere.
  - Redacta textos de marketing con el tono de la marca.
  - Devuelve la respuesta por JSON o en streaming (SSE).
  - Valida que los competidores propuestos existan en los resultados de búsqueda.
  - Permite aprobar o descartar competidores antes de guardarlos.

## Tecnologías

- **Node.js + Express 5**
- **Supabase** (PostgreSQL, Storage y RLS)
- **JWT** para sesiones
- **bcryptjs** para contraseñas
- **OpenAI SDK** apuntando a **OpenRouter** para el asistente
- **Tavily** para búsqueda web
- **node:test** para pruebas automáticas

## Requisitos

- [Node.js](https://nodejs.org/es/) 18 o superior.
- Un proyecto activo en [Supabase](https://supabase.com/).
- Una llave de [OpenRouter](https://openrouter.ai/keys) solo si se usa el asistente.
- Una llave de [Tavily](https://tavily.com) solo si se usa la búsqueda web del asistente.

## Instalación

```bash
git clone <url-del-repositorio>
cd Base-datos-lenceria
npm install
```

Copia `.env.example` a `.env` y completa los valores:

```env
# Supabase (obligatorio)
SUPABASE_URL=https://tu-proyecto.supabase.co
SUPABASE_SERVICE_ROLE_KEY=tu-service-role-key

# Seguridad (obligatorio)
JWT_SECRET=una-cadena-larga-y-aleatoria

# Administrador inicial (opcional)
# Si defines estas variables, el backend crea el administrador al arrancar
# solo cuando el correo todavía no existe. No hay contraseña por defecto.
ADMIN_EMAIL=tu-correo@dominio.com
ADMIN_PASSWORD=una-contraseña-larga-y-única

# Asistente de negocios (opcional)
OPENROUTER_API_KEY=tu-llave-de-openrouter
OPENROUTER_BASE_URL=https://openrouter.ai/api/v1
OPENROUTER_MODEL=nvidia/nemotron-3-ultra-550b-a55b:free
OPENROUTER_MODEL_RAPIDO=meta/muse-ember-1.1:free
OPENROUTER_FALLBACK_MODELS=meta/muse-ember-1.1:free
TAVILY_API_KEY=tu-llave-de-tavily

# Límites del asistente (opcionales)
ASISTENTE_MAX_MENSAJES_HORA=10
ASISTENTE_MAX_BUSQUEDAS=4
```

> Las llaves de OpenRouter y Tavily viven solo en el backend. Nunca deben exponerse en el frontend ni subirse al repositorio.

### Base de datos

La base debe tener las tablas de usuarios, roles, productos, categorías, variantes, imágenes, carrito, pedidos, descuentos y configuración. La tabla `Rol` debe incluir al menos los registros `admin`, `vendedor` y `cliente`.

El backend usa `SUPABASE_SERVICE_ROLE_KEY` para operar desde el servidor y saltar RLS de forma controlada.

## Ejecución

```bash
# Desarrollo con recarga automática
npm run dev

# Producción
npm start
```

El servidor escucha por defecto en `http://localhost:3000`.

## Docker

El repositorio incluye un `Dockerfile` listo para producción:

```bash
docker build -t markethub-backend .
docker run --rm -p 3000:3000 --env-file .env markethub-backend
```

La imagen:

- instala solo dependencias de producción con el lockfile,
- ejecuta el proceso con el usuario `node`, sin privilegios de root,
- expone el puerto `3000`,
- incluye un `HEALTHCHECK` contra `/`.

Define las variables de entorno con `--env-file` o con las del proveedor de hosting. En producción, configura `CORS_ORIGIN` con el dominio público del frontend.

## Scripts

| Comando | Descripción |
| --- | --- |
| `npm start` | Inicia el servidor. |
| `npm run dev` | Inicia con Nodemon. |
| `npm test` | Ejecuta todas las pruebas. |
| `npm run test:asistente` | Pruebas del asistente con modelo simulado. |
| `npm run asistente:probar` | Prueba manual contra OpenRouter. |

## Asistente de negocios

El asistente está pensado para el panel de administración y requiere sesión con rol `admin`.

### Modos

| Modo | Uso |
| --- | --- |
| `general` | Preguntas libres sobre la tienda. |
| `mercado` | Contexto del mercado de lencería en Colombia. |
| `competencia` | Competidores, precios y promociones. |
| `estrategia` | Ideas para vender más y diferenciarse. |
| `inventario` | Qué reponer, qué no se vende y márgenes. |
| `contenido` | Descripciones, redes sociales y WhatsApp. |

### Endpoints

- `POST /api/asistente/chat` — respuesta completa en JSON.
- `POST /api/asistente/chat/stream` — respuesta por SSE mientras se escribe.
- `GET /api/asistente/cuota` — consultas disponibles del día.
- `GET /api/asistente/competidores` — competidores aprobados.
- `POST /api/asistente/competidores` — aprobar o descartar un competidor.

### Streaming

El endpoint de streaming envía eventos SSE:

| Evento | Contenido |
| --- | --- |
| `estado` | Estado del trabajo (por ejemplo, consultando datos). |
| `delta` | Fragmento de texto generado. |
| `reiniciar` | El cliente debe limpiar el borrador y empezar de nuevo. |
| `fin` | Respuesta completa, fuentes, competidores y cuota. |
| `error` | Error legible para mostrar al administrador. |

En producción, el proxy debe permitir respuestas sin buffer. El backend ya envía `X-Accel-Buffering: no`.

### Modelos

- **Modelo rápido** (`OPENROUTER_MODEL_RAPIDO`): preguntas generales y redacción.
- **Modelo principal** (`OPENROUTER_MODEL`): mercado, competencia, estrategia e inventario.
- **Respaldos** (`OPENROUTER_FALLBACK_MODELS`): se usan si el modelo del modo falla.

Los tres son configurables sin cambiar código.

## Endpoints principales

### Usuarios (`/usuarios`)

- `POST /usuarios` — registrar cliente.
- `POST /usuarios/login` — iniciar sesión y obtener JWT.
- `GET /usuarios/perfil` — perfil del usuario autenticado.
- `PATCH /usuarios/perfil` — actualizar datos propios.
- `GET /usuarios` — listar usuarios (admin).

### Productos (`/productos`)

- `GET /productos` — catálogo público.
- `GET /productos/buscar?q=...` — búsqueda por nombre o categoría.
- `POST /productos` — crear producto (admin).
- `POST /productos/:id/imagenes` — subir imágenes (admin).

### Carrito (`/carrito`)

- `GET /carrito` — productos del carrito.
- `POST /carrito` — añadir producto.
- `DELETE /carrito/:id` — eliminar producto.

### Otros módulos

- `/categorias` — categorías del catálogo.
- `/pedidos` — pedidos y seguimiento.
- `/descuentos` — cupones y descuentos.
- `/api/dashboard` — métricas del negocio.
- `/configuracion` — datos de la tienda y guía de tono.

## Estructura del proyecto

```text
Base-datos-lenceria/
├── config/              # Clientes de Supabase
├── scripts/             # Utilidades y pruebas manuales
├── src/
│   ├── controller/      # Controladores HTTP
│   ├── middlewares/     # Autenticación, validaciones e imágenes
│   ├── routes/          # Rutas de la API
│   ├── services/        # Lógica de negocio y consultas
│   ├── utils/           # JWT, caché, prompts y cálculos
│   └── app.js           # Punto de entrada de Express
├── test/                # Pruebas automáticas
├── .env.example         # Plantilla de variables de entorno
└── package.json
```

## Seguridad

- Contraseñas con `bcryptjs` y salt.
- Rutas protegidas con JWT y control de roles.
- Llaves sensibles solo en el backend.
- CORS limitado a los orígenes configurados.
- El asistente no ejecuta SQL: solo usa herramientas con parámetros validados.
- Los competidores se guardan únicamente después de que un administrador los aprueba.
- No hay contraseña de administrador por defecto en el código.

Para producción, define `CORS_ORIGIN` con el dominio del frontend y usa variables de entorno del proveedor de hosting.

## Pruebas

```bash
npm test
npm run test:asistente
```

Las pruebas del asistente usan un cliente simulado: no consumen cuota ni necesitan red.
