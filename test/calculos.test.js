// Pruebas de los cálculos del asistente (sin base de datos ni red).
// Ejecutar: npm test
const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
    ritmoDiario,
    diasDeStock,
    cantidadAReponer,
    margenPorcentaje,
    margenConDescuento,
    clasificarUrgencia,
    resumirVentas
} = require('../src/utils/calculosAsistente');

const cerca = (valor, esperado, margen = 1e-9) =>
    assert.ok(
        Math.abs(valor - esperado) < margen,
        `se esperaba ${esperado} y llegó ${valor}`
    );

// ------------------------------------------------------------
// Fórmulas básicas
// ------------------------------------------------------------

test('margen: calcula el porcentaje que queda sobre el precio de venta', () => {
    assert.equal(margenPorcentaje(100000, 40000), 60);
    assert.equal(margenPorcentaje(100000, 50000), 50);
    assert.equal(margenPorcentaje(100000, 0), 100);
});

test('margen: devuelve null si falta precio o costo válido', () => {
    assert.equal(margenPorcentaje(0, 40000), null);
    assert.equal(margenPorcentaje(-1000, 40000), null);
    assert.equal(margenPorcentaje(100000, null), null);
    assert.equal(margenPorcentaje(100000, undefined), null);
    assert.equal(margenPorcentaje(100000, 'no-es-un-costo'), null);
});

test('margen con descuento: baja la ganancia al descontar el precio', () => {
    // 100.000 con 20% de descuento se vende en 80.000; con costo 50.000 queda 37,5%.
    cerca(margenConDescuento(100000, 50000, 20), 37.5);
    assert.equal(margenConDescuento(100000, 50000, 0), 50);
});

test('ritmo diario: divide las unidades entre los días de la ventana', () => {
    cerca(ritmoDiario(13, 30), 13 / 30);
    assert.equal(ritmoDiario(10, 0), 0);
    assert.equal(ritmoDiario(null, 30), 0);
});

test('días de stock: cuánto alcanza el inventario al ritmo actual', () => {
    assert.equal(diasDeStock(4, 0.2), 20);
    assert.equal(diasDeStock(0, 0.2), 0);
    assert.equal(diasDeStock(10, 0), null);
});

test('cantidad a reponer: cubre los días objetivo sin pasarse', () => {
    // 0,2 al día por 30 días = 6; tiene 4, repone 2.
    assert.equal(cantidadAReponer(4, 0.2, 30), 2);
    // Ya tiene suficiente: no repone.
    assert.equal(cantidadAReponer(10, 0.2, 30), 0);
    // Nunca devuelve cantidades negativas.
    assert.equal(cantidadAReponer(50, 0, 30), 0);
});

test('urgencia: clasifica según stock y días restantes', () => {
    assert.equal(clasificarUrgencia(0, null), 'agotado');
    assert.equal(clasificarUrgencia(-1, 100), 'agotado');
    assert.equal(clasificarUrgencia(5, 7), 'critica');
    assert.equal(clasificarUrgencia(5, 8), 'alta');
    assert.equal(clasificarUrgencia(5, 14), 'alta');
    assert.equal(clasificarUrgencia(5, 15), 'media');
    assert.equal(clasificarUrgencia(5, null), 'media');
});

// ------------------------------------------------------------
// Resumen de ventas
// ------------------------------------------------------------

const lineas = [
    {
        pedido_id: 1,
        id_producto: 10,
        nombre: 'Conjunto Cocoa',
        categoria: 'Conjuntos',
        cantidad: 2,
        subtotal: 200000,
        costo: 100000
    },
    {
        pedido_id: 1,
        id_producto: 11,
        nombre: 'Body Sedoso',
        categoria: 'Bodies',
        cantidad: 1,
        subtotal: 50000,
        costo: 25000
    },
    {
        pedido_id: 2,
        id_producto: 10,
        nombre: 'Conjunto Cocoa',
        categoria: 'Conjuntos',
        cantidad: 1,
        subtotal: 100000,
        costo: null
    }
];

test('resumen de ventas: suma pedidos, unidades e ingresos', () => {
    const resumen = resumirVentas(lineas);

    assert.equal(resumen.totales.pedidos, 2);
    assert.equal(resumen.totales.unidades, 4);
    assert.equal(resumen.totales.ingresos, 350000);
});

test('resumen de ventas: calcula el margen solo con las líneas que tienen costo', () => {
    const resumen = resumirVentas(lineas);

    // Costo conocido: 250.000 de ingresos y 225.000 de costo => 10% de margen.
    assert.equal(resumen.totales.margenPct, 10);
    // 250.000 de 350.000 tienen costo cargado => 71,4% de cobertura.
    assert.equal(resumen.totales.coberturaCostoPct, 71.4);
});

test('resumen de ventas: agrupa por categoría y producto, de mayor a menor', () => {
    const resumen = resumirVentas(lineas);

    assert.deepEqual(
        resumen.porCategoria.map((c) => c.categoria),
        ['Conjuntos', 'Bodies']
    );
    assert.equal(resumen.porCategoria[0].ingresos, 300000);
    assert.equal(resumen.porCategoria[0].margenPct, 0);
    assert.equal(resumen.porCategoria[1].margenPct, 50);

    assert.equal(resumen.productos[0].nombre, 'Conjunto Cocoa');
    assert.equal(resumen.productos[0].unidades, 3);
    assert.equal(resumen.productos[1].nombre, 'Body Sedoso');
});

test('resumen de ventas: respeta el límite de productos devueltos', () => {
    const resumen = resumirVentas(lineas, { limite: 1 });
    assert.equal(resumen.productos.length, 1);
});

test('resumen de ventas: sin líneas devuelve cifras en cero', () => {
    const resumen = resumirVentas([]);

    assert.equal(resumen.totales.pedidos, 0);
    assert.equal(resumen.totales.unidades, 0);
    assert.equal(resumen.totales.ingresos, 0);
    assert.equal(resumen.totales.margenPct, null);
    assert.equal(resumen.totales.coberturaCostoPct, null);
    assert.deepEqual(resumen.porCategoria, []);
    assert.deepEqual(resumen.productos, []);
});
