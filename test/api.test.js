// Pruebas de la API con supertest (sin base de datos).
//
// Solo se prueban rutas y validaciones que responden antes de consultar
// Supabase. Las credenciales se reemplazan por valores falsos para que una
// prueba nunca pueda escribir en la base real.
//
// Ejecutar: npm test
const { test } = require('node:test');
const assert = require('node:assert/strict');

// Deben existir antes de cargar app.js (dotenv no sobrescribe lo ya definido).
process.env.SUPABASE_URL = 'http://127.0.0.1:9';
process.env.SUPABASE_PUBLISHABLE_KEY = 'llave-de-prueba';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'llave-de-prueba';
process.env.JWT_SECRET = 'secreto-de-prueba-suficientemente-largo';
process.env.OPENROUTER_API_KEY = 'llave-de-prueba';
process.env.CORS_ORIGIN = 'http://localhost:5173';

const request = require('supertest');
const app = require('../src/app');

// ------------------------------------------------------------
// Ruta principal y rutas inexistentes
// ------------------------------------------------------------

test('GET / responde activo y lista las rutas de la API', async () => {
    const res = await request(app).get('/');

    assert.equal(res.status, 200);
    assert.equal(res.body.estado, 'activo');
    assert.match(res.body.mensaje, /funcionando/);
    assert.equal(res.body.rutas.asistente, '/api/asistente');
    assert.equal(res.body.rutas.productos, '/productos');
});

test('una ruta inexistente responde 404 con la ruta pedida', async () => {
    const res = await request(app).get('/ruta-que-no-existe');

    assert.equal(res.status, 404);
    assert.equal(res.body.error, 'Ruta no encontrada');
    assert.equal(res.body.ruta, '/ruta-que-no-existe');
});

test('un JSON mal formado responde 400', async () => {
    const res = await request(app)
        .post('/usuarios/login')
        .set('Content-Type', 'application/json')
        .send('{"email":');

    assert.equal(res.status, 400);
    assert.match(res.body.error, /JSON/);
});

// ------------------------------------------------------------
// Rutas protegidas: sin sesión no deben llegar a la base
// ------------------------------------------------------------

test('GET /usuarios/perfil sin token responde 401', async () => {
    const res = await request(app).get('/usuarios/perfil');

    assert.equal(res.status, 401);
    assert.match(res.body.error, /iniciar sesión/);
});

test('GET /carrito sin token responde 401', async () => {
    const res = await request(app).get('/carrito');

    assert.equal(res.status, 401);
});

test('POST /productos sin token responde 401', async () => {
    const res = await request(app).post('/productos').send({ nombre: 'Prueba' });

    assert.equal(res.status, 401);
});

test('GET /pedidos sin token responde 401', async () => {
    const res = await request(app).get('/pedidos');

    assert.equal(res.status, 401);
});

// ------------------------------------------------------------
// Validaciones previas a la base de datos
// ------------------------------------------------------------

test('POST /usuarios/login sin datos responde 400', async () => {
    const res = await request(app).post('/usuarios/login').send({});

    assert.equal(res.status, 400);
    assert.match(res.body.error, /objeto JSON/);
});

test('POST /productos sin datos responde 401 antes de validar', async () => {
    // El permiso se revisa antes que el body: sin sesión no hay validación.
    const res = await request(app).post('/productos').send();

    assert.equal(res.status, 401);
});

test('GET /productos/abc responde 400 por ID inválido', async () => {
    const res = await request(app).get('/productos/abc');

    assert.equal(res.status, 400);
    assert.match(res.body.error, /ID/);
});

test('GET /productos/0 responde 400 por ID inválido', async () => {
    const res = await request(app).get('/productos/0');

    assert.equal(res.status, 400);
});

test('GET /pedidos/abc/seguimiento responde 400 por ID inválido', async () => {
    const res = await request(app).get('/pedidos/abc/seguimiento');

    assert.equal(res.status, 400);
});

// ------------------------------------------------------------
// CORS
// ------------------------------------------------------------

test('CORS: permite el origen configurado', async () => {
    const res = await request(app)
        .get('/')
        .set('Origin', 'http://localhost:5173');

    assert.equal(res.status, 200);
    assert.equal(
        res.headers['access-control-allow-origin'],
        'http://localhost:5173'
    );
});

test('CORS: no autoriza orígenes desconocidos', async () => {
    const res = await request(app).get('/').set('Origin', 'http://sitio-malicioso.test');

    assert.equal(res.status, 200);
    assert.equal(res.headers['access-control-allow-origin'], undefined);
});

test('CORS: responde las solicitudes preliminares OPTIONS con 204', async () => {
    const res = await request(app)
        .options('/productos')
        .set('Origin', 'http://localhost:5173')
        .set('Access-Control-Request-Method', 'GET');

    assert.equal(res.status, 204);
});
