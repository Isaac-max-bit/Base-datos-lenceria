// Pruebas de la lógica de descuentos (sin base de datos).
// Ejecutar: npm test
const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
    normalizar,
    calcularMonto,
    estaVigente
} = require('../src/services/descuento.servicio');

const valido = (datos, parcial = false) => {
    const resultado = normalizar(datos, parcial);
    assert.equal(resultado.error, undefined, resultado.error);
    return resultado.datos;
};

const invalido = (datos, mensaje, parcial = false) => {
    const resultado = normalizar(datos, parcial);
    assert.ok(resultado.error, 'se esperaba un error de validación');
    if (mensaje) assert.match(resultado.error, mensaje);
};

// ------------------------------------------------------------
// Normalización de datos
// ------------------------------------------------------------

test('normaliza el código a mayúsculas y sin espacios', () => {
    const datos = valido({
        codigo: ' promo 10 ',
        tipo: 'porcentaje',
        valor: '10'
    });

    assert.deepEqual(datos, {
        codigo: 'PROMO10',
        tipo: 'porcentaje',
        valor: 10
    });
});

test('rechaza códigos demasiado cortos o con caracteres inválidos', () => {
    invalido({ codigo: 'ab', tipo: 'monto', valor: 5000 }, /3 a 30/);
    invalido({ codigo: 'promo!', tipo: 'monto', valor: 5000 }, /3 a 30/);
});

test('rechaza un tipo que no sea porcentaje o monto', () => {
    invalido({ codigo: 'PROMO', tipo: 'otro', valor: 10 }, /porcentaje.*monto/);
});

test('rechaza valores en cero, negativos o no numéricos', () => {
    invalido({ codigo: 'PROMO', tipo: 'monto', valor: 0 }, /mayor que 0/);
    invalido({ codigo: 'PROMO', tipo: 'monto', valor: -5000 }, /mayor que 0/);
    invalido({ codigo: 'PROMO', tipo: 'monto', valor: 'abc' }, /mayor que 0/);
});

test('un porcentaje no puede superar 100', () => {
    invalido({ codigo: 'PROMO', tipo: 'porcentaje', valor: 150 }, /no puede superar 100/);
    valido({ codigo: 'PROMO', tipo: 'porcentaje', valor: 100 });
});

test('rechaza compras mínimas negativas y usos máximos no enteros', () => {
    invalido(
        { codigo: 'PROMO', tipo: 'monto', valor: 5000, minimo_compra: -1 },
        /no puede ser negativa/
    );
    invalido(
        { codigo: 'PROMO', tipo: 'monto', valor: 5000, usos_maximos: 2.5 },
        /entero mayor que 0/
    );
});

test('rechaza fechas inválidas y fechas invertidas', () => {
    invalido(
        { codigo: 'PROMO', tipo: 'monto', valor: 5000, fecha_inicio: 'no-es-fecha' },
        /fechas no es válida/
    );
    invalido(
        {
            codigo: 'PROMO',
            tipo: 'monto',
            valor: 5000,
            fecha_inicio: '2026-12-31',
            fecha_fin: '2026-01-01'
        },
        /no puede ser anterior/
    );
});

test('acepta fechas válidas y las normaliza a ISO', () => {
    const datos = valido({
        codigo: 'PROMO',
        tipo: 'monto',
        valor: 5000,
        fecha_inicio: '2026-01-01',
        fecha_fin: '2026-12-31'
    });

    assert.match(datos.fecha_inicio, /^2026-01-01T/);
    assert.match(datos.fecha_fin, /^2026-12-31T/);
});

test('en modo parcial permite validar solo los campos enviados', () => {
    const datos = valido({ descripcion: '  Rebajas de temporada  ' }, true);
    assert.deepEqual(datos, { descripcion: 'Rebajas de temporada' });
});

// ------------------------------------------------------------
// Monto del descuento
// ------------------------------------------------------------

test('descuento en porcentaje: aplica sobre el subtotal', () => {
    assert.equal(calcularMonto({ tipo: 'porcentaje', valor: 10 }, 100000), 10000);
    assert.equal(calcularMonto({ tipo: 'porcentaje', valor: 10.5 }, 100000), 10500);
});

test('descuento en monto fijo: resta el valor indicado', () => {
    assert.equal(calcularMonto({ tipo: 'monto', valor: 5000 }, 20000), 5000);
});

test('el descuento nunca deja el total por debajo de cero', () => {
    assert.equal(calcularMonto({ tipo: 'monto', valor: 30000 }, 20000), 20000);
    assert.equal(calcularMonto({ tipo: 'porcentaje', valor: 100 }, 20000), 20000);
});

test('sin subtotal o sin valor no hay descuento', () => {
    assert.equal(calcularMonto({ tipo: 'monto', valor: 5000 }, 0), 0);
    assert.equal(calcularMonto({ tipo: 'monto', valor: 5000 }, -1000), 0);
    assert.equal(calcularMonto({ tipo: 'monto' }, 20000), 0);
});

// ------------------------------------------------------------
// Vigencia
// ------------------------------------------------------------

const ahora = new Date('2026-06-15T12:00:00Z').getTime();

test('vigente: activo, con usos disponibles y dentro de fechas', () => {
    assert.equal(
        estaVigente(
            {
                activo: true,
                usos: 2,
                usos_maximos: 5,
                fecha_inicio: '2026-01-01T00:00:00Z',
                fecha_fin: '2026-12-31T00:00:00Z'
            },
            ahora
        ),
        true
    );
});

test('no vigente: inactivo o con los usos agotados', () => {
    assert.equal(estaVigente({ activo: false, usos: 0 }, ahora), false);
    assert.equal(
        estaVigente({ activo: true, usos: 5, usos_maximos: 5 }, ahora),
        false
    );
});

test('no vigente: antes de la fecha de inicio o después de la fecha final', () => {
    assert.equal(
        estaVigente(
            { activo: true, fecha_inicio: '2026-07-01T00:00:00Z' },
            ahora
        ),
        false
    );
    assert.equal(
        estaVigente(
            { activo: true, fecha_fin: '2026-06-01T00:00:00Z' },
            ahora
        ),
        false
    );
});

test('vigente: sin límite de usos ni fechas definidas', () => {
    assert.equal(estaVigente({ activo: true }, ahora), true);
});
