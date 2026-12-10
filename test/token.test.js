// Pruebas de los tokens de sesión (sin base de datos).
// Ejecutar: npm test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

// La clave debe existir antes de cargar token.js, porque la lee al importarse.
process.env.JWT_SECRET = 'secreto-de-prueba-suficientemente-largo';

const { firmarToken, verificarToken } = require('../src/utils/token');

test('firma un token y lo verifica con los datos del usuario', () => {
    const token = firmarToken({ id_usuario: 7, rol: 'ADMIN' });
    const datos = verificarToken(token);

    assert.ok(datos);
    assert.equal(datos.sub, '7');
    assert.equal(datos.rol, 'ADMIN');
});

test('un token alterado no es válido', () => {
    const token = firmarToken({ id_usuario: 7, rol: 'CLIENTE' });
    const alterado = `${token.slice(0, -2)}xx`;

    assert.equal(verificarToken(alterado), null);
});

test('un token firmado con otra clave no es válido', () => {
    const ajeno = jwt.sign({ sub: '7' }, 'otra-clave-completamente-distinta');

    assert.equal(verificarToken(ajeno), null);
});

test('un token vencido no es válido', () => {
    const vencido = jwt.sign(
        { sub: '7' },
        process.env.JWT_SECRET,
        { expiresIn: '-1s' }
    );

    assert.equal(verificarToken(vencido), null);
});

test('un texto que no es un token devuelve null', () => {
    assert.equal(verificarToken('esto-no-es-un-token'), null);
    assert.equal(verificarToken(''), null);
    assert.equal(verificarToken(undefined), null);
});
