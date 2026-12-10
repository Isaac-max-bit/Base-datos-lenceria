// Pruebas de los middlewares de validación y permisos (sin base de datos).
// Ejecutar: npm test
const { test } = require('node:test');
const assert = require('node:assert/strict');

// Sin credenciales de Supabase: autenticar nunca debe intentar conectarse.
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
process.env.JWT_SECRET = 'secreto-de-prueba-suficientemente-largo';

const { validarId, validarBody } = require('../src/middlewares/validar');
const {
    autenticar,
    requiereRol,
    esMismoUsuarioOAdmin
} = require('../src/middlewares/auth');
const { firmarToken } = require('../src/utils/token');

// Respuesta simulada: guarda el código y el cuerpo para revisarlos.
const respuesta = () => ({
    statusCode: null,
    body: null,
    status(codigo) {
        this.statusCode = codigo;
        return this;
    },
    json(cuerpo) {
        this.body = cuerpo;
        return this;
    }
});

const peticion = (extra = {}) => ({
    params: {},
    body: {},
    get: () => undefined,
    ...extra
});

// Ejecuta un middleware síncrono y dice si llamó a next().
const ejecutar = (middleware, req) => {
    const res = respuesta();
    let siguiente = false;
    middleware(req, res, () => {
        siguiente = true;
    });
    return { res, siguiente };
};

// ------------------------------------------------------------
// validarId
// ------------------------------------------------------------

test('validarId: acepta enteros positivos', () => {
    const { res, siguiente } = ejecutar(validarId, peticion({ params: { id: '5' } }));
    assert.equal(siguiente, true);
    assert.equal(res.statusCode, null);
});

test('validarId: rechaza texto, cero, negativos y decimales', () => {
    for (const id of ['abc', '0', '-1', '1.5', '', undefined]) {
        const { res, siguiente } = ejecutar(validarId, peticion({ params: { id } }));
        assert.equal(siguiente, false, `id ${id} no debía pasar`);
        assert.equal(res.statusCode, 400);
        assert.match(res.body.error, /número entero positivo/);
    }
});

// ------------------------------------------------------------
// validarBody
// ------------------------------------------------------------

test('validarBody: acepta un objeto con datos', () => {
    const { siguiente } = ejecutar(validarBody, peticion({ body: { nombre: 'Conjunto' } }));
    assert.equal(siguiente, true);
});

test('validarBody: rechaza body vacío, nulo, arreglos o texto', () => {
    for (const body of [undefined, null, {}, [], 'texto']) {
        const { res, siguiente } = ejecutar(validarBody, peticion({ body }));
        assert.equal(siguiente, false);
        assert.equal(res.statusCode, 400);
        assert.match(res.body.error, /objeto JSON/);
    }
});

// ------------------------------------------------------------
// requiereRol
// ------------------------------------------------------------

test('requiereRol: exige sesión', () => {
    const { res, siguiente } = ejecutar(requiereRol('admin'), peticion());
    assert.equal(siguiente, false);
    assert.equal(res.statusCode, 401);
});

test('requiereRol: bloquea un rol sin permiso', () => {
    const req = peticion({ usuario: { id_usuario: 1, rol: 'CLIENTE' } });
    const { res, siguiente } = ejecutar(requiereRol('admin', 'vendedor'), req);

    assert.equal(siguiente, false);
    assert.equal(res.statusCode, 403);
    assert.match(res.body.error, /permisos/);
});

test('requiereRol: acepta el rol sin distinguir mayúsculas', () => {
    for (const rol of ['ADMIN', 'admin', 'Admin']) {
        const req = peticion({ usuario: { id_usuario: 1, rol } });
        const { siguiente } = ejecutar(requiereRol('admin'), req);
        assert.equal(siguiente, true, `rol ${rol} debía pasar`);
    }
});

// ------------------------------------------------------------
// esMismoUsuarioOAdmin
// ------------------------------------------------------------

test('esMismoUsuarioOAdmin: deja pasar al propio usuario', () => {
    const req = peticion({
        usuario: { id_usuario: 5, rol: 'CLIENTE' },
        params: { id: '5' }
    });
    const { siguiente } = ejecutar(esMismoUsuarioOAdmin, req);
    assert.equal(siguiente, true);
});

test('esMismoUsuarioOAdmin: deja pasar a un administrador con otro id', () => {
    const req = peticion({
        usuario: { id_usuario: 9, rol: 'ADMIN' },
        params: { id: '5' }
    });
    const { siguiente } = ejecutar(esMismoUsuarioOAdmin, req);
    assert.equal(siguiente, true);
});

test('esMismoUsuarioOAdmin: bloquea a otro usuario', () => {
    const req = peticion({
        usuario: { id_usuario: 5, rol: 'CLIENTE' },
        params: { id: '9' }
    });
    const { res, siguiente } = ejecutar(esMismoUsuarioOAdmin, req);

    assert.equal(siguiente, false);
    assert.equal(res.statusCode, 403);
});

test('esMismoUsuarioOAdmin: exige sesión', () => {
    const { res, siguiente } = ejecutar(
        esMismoUsuarioOAdmin,
        peticion({ params: { id: '5' } })
    );
    assert.equal(siguiente, false);
    assert.equal(res.statusCode, 401);
});

// ------------------------------------------------------------
// autenticar (solo los casos que no tocan la base)
// ------------------------------------------------------------

test('autenticar: sin encabezado Authorization responde 401', async () => {
    const res = respuesta();
    let siguiente = false;

    await autenticar(peticion(), res, () => {
        siguiente = true;
    });

    assert.equal(siguiente, false);
    assert.equal(res.statusCode, 401);
    assert.match(res.body.error, /iniciar sesión/);
});

test('autenticar: rechaza un esquema que no sea Bearer', async () => {
    const res = respuesta();
    await autenticar(
        peticion({ get: () => 'Basic abc123' }),
        res,
        () => {}
    );

    assert.equal(res.statusCode, 401);
});

test('autenticar: rechaza un token inválido', async () => {
    const res = respuesta();
    await autenticar(
        peticion({ get: () => 'Bearer token-invalido' }),
        res,
        () => {}
    );

    assert.equal(res.statusCode, 401);
    assert.match(res.body.error, /sesión expiró|iniciar sesión/);
});

test('autenticar: avisa si falta la service role key', async () => {
    const res = respuesta();
    const token = firmarToken({ id_usuario: 1, rol: 'ADMIN' });

    await autenticar(
        peticion({ get: () => `Bearer ${token}` }),
        res,
        () => {}
    );

    assert.equal(res.statusCode, 500);
    assert.match(res.body.error, /SUPABASE_SERVICE_ROLE_KEY/);
});
