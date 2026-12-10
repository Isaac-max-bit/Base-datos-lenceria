const { redondear, diasEntreFechas } = require('./consultas');

// ============================================================
// CÁLCULOS DEL ASISTENTE DE NEGOCIOS
// Funciones puras (sin base de datos): reciben filas ya leídas y devuelven
// resúmenes compactos. Así se pueden probar con datos de ejemplo.
//
// Regla de privacidad: ninguna función devuelve el costo en pesos, solo
// márgenes en porcentaje. Los resultados son los que verá el modelo.
// ============================================================

const URGENCIAS = ['agotado', 'critica', 'alta', 'media'];

// ------------------------------------------------------------
// Fórmulas básicas
// ------------------------------------------------------------

const ritmoDiario = (unidades, dias) => (dias > 0 ? (Number(unidades) || 0) / dias : 0);

// Días que alcanza el stock al ritmo actual. null si no hay ventas.
const diasDeStock = (stock, ritmo) => (ritmo > 0 ? (Number(stock) || 0) / ritmo : null);

const cantidadAReponer = (stock, ritmo, diasObjetivo) =>
    Math.max(0, Math.ceil(ritmo * diasObjetivo - (Number(stock) || 0)));

const costoValido = (costo) => costo !== null && costo !== undefined && Number.isFinite(Number(costo));

// Margen sobre el precio de venta, en %. null si falta precio o costo.
const margenPorcentaje = (precio, costo) => {
    const venta = Number(precio);
    if (!(venta > 0) || !costoValido(costo)) return null;

    return ((venta - Number(costo)) / venta) * 100;
};

const margenConDescuento = (precio, costo, descuentoPct) =>
    margenPorcentaje(Number(precio) * (1 - (Number(descuentoPct) || 0) / 100), costo);

const clasificarUrgencia = (stock, dias) => {
    if (stock <= 0) return 'agotado';
    if (dias !== null && dias <= 7) return 'critica';
    if (dias !== null && dias <= 14) return 'alta';
    return 'media';
};

const pct = (valor) => (valor === null ? null : redondear(valor, 1));

// ------------------------------------------------------------
// Margen de cada producto según el costo cargado
//   costos: Map(id_producto -> { costo, estimado })
// ------------------------------------------------------------

const margenesPorProducto = (productos, costos) => {
    const margenes = new Map();

    for (const producto of productos) {
        const registro = costos?.get(producto.id_producto);

        margenes.set(
            producto.id_producto,
            registro ? margenPorcentaje(producto.precio, registro.costo) : null
        );
    }

    return margenes;
};

// ------------------------------------------------------------
// Reposición por talla y color
//   variantes: [{ id_variante, id_producto, nombre, categoria, talla, color, stock }]
//   ventasPorVariante: Map(id_variante -> unidades vendidas en la ventana)
// ------------------------------------------------------------

const construirReposicion = ({
    variantes,
    ventasPorVariante,
    diasVentana,
    diasObjetivo,
    margenes = new Map(),
    pedidosEnPeriodo = 0,
    limite = 20
}) => {
    const candidatas = [];

    for (const variante of variantes) {
        const vendidas = ventasPorVariante.get(variante.id_variante) || 0;
        if (vendidas === 0) continue; // Sin ventas no hay ritmo: eso es "estancado".

        const stock = Number(variante.stock) || 0;
        const ritmo = ritmoDiario(vendidas, diasVentana);
        const dias = diasDeStock(stock, ritmo);
        const reponer = cantidadAReponer(stock, ritmo, diasObjetivo);

        if (stock > 0 && reponer === 0) continue;

        candidatas.push({
            id_producto: variante.id_producto,
            nombre: variante.nombre,
            talla: variante.talla,
            color: variante.color,
            stock,
            vendidasEnPeriodo: vendidas,
            ritmoDiario: redondear(ritmo, 2),
            diasDeStock: dias === null ? null : redondear(dias, 1),
            reponerSugerido: Math.max(reponer, stock === 0 ? 1 : 0),
            urgencia: clasificarUrgencia(stock, dias),
            margenPct: pct(margenes.get(variante.id_producto) ?? null)
        });
    }

    candidatas.sort(
        (a, b) =>
            URGENCIAS.indexOf(a.urgencia) - URGENCIAS.indexOf(b.urgencia) ||
            (a.diasDeStock ?? 0) - (b.diasDeStock ?? 0) ||
            b.vendidasEnPeriodo - a.vendidasEnPeriodo
    );

    return {
        ventanaDias: diasVentana,
        objetivoDias: diasObjetivo,
        pedidosEnPeriodo,
        // Con pocos pedidos el ritmo de venta no es confiable.
        datosSuficientes: pedidosEnPeriodo >= 10,
        variantesQueRequierenReposicion: candidatas.length,
        items: candidatas.slice(0, limite)
    };
};

// ------------------------------------------------------------
// Productos con stock y sin ventas en el periodo
//   ventasPorProducto: Map(id_producto -> { unidadesPeriodo, ultimaVenta })
//   hoy: "YYYY-MM-DD" (hora de Colombia)
// ------------------------------------------------------------

const construirEstancados = ({
    variantes,
    ventasPorProducto,
    hoy,
    dias,
    margenes = new Map(),
    limite = 20
}) => {
    const productos = new Map();

    for (const variante of variantes) {
        const actual = productos.get(variante.id_producto) || {
            id_producto: variante.id_producto,
            nombre: variante.nombre,
            categoria: variante.categoria,
            precio: Number(variante.precio) || 0,
            stock: 0
        };

        actual.stock += Number(variante.stock) || 0;
        productos.set(variante.id_producto, actual);
    }

    const estancados = [];

    for (const producto of productos.values()) {
        if (producto.stock <= 0) continue;

        const ventas = ventasPorProducto.get(producto.id_producto);
        if ((ventas?.unidadesPeriodo || 0) > 0) continue;

        const ultimaVenta = ventas?.ultimaVenta ?? null;

        estancados.push({
            id_producto: producto.id_producto,
            nombre: producto.nombre,
            categoria: producto.categoria,
            stock: producto.stock,
            precio: redondear(producto.precio),
            valorEnPrecioVenta: redondear(producto.stock * producto.precio),
            ultimaVenta,
            diasSinVenta: ultimaVenta ? diasEntreFechas(ultimaVenta, hoy) : null,
            nuncaVendido: ultimaVenta === null,
            margenPct: pct(margenes.get(producto.id_producto) ?? null)
        });
    }

    estancados.sort((a, b) => b.valorEnPrecioVenta - a.valorEnPrecioVenta);

    return {
        sinVentasEnDias: dias,
        totalEstancados: estancados.length,
        unidadesEstancadas: estancados.reduce((suma, p) => suma + p.stock, 0),
        valorEstancadoEnPrecioVenta: redondear(
            estancados.reduce((suma, p) => suma + p.valorEnPrecioVenta, 0)
        ),
        items: estancados.slice(0, limite)
    };
};

// ------------------------------------------------------------
// Margen por producto (y con un descuento simulado)
//   productos: [{ id_producto, nombre, categoria, precio }]
//   costos: Map(id_producto -> { costo, estimado })
// ------------------------------------------------------------

const construirMargenes = ({ productos, costos, descuento = 0, limite = 20 }) => {
    const conCosto = [];
    const sinCosto = [];

    for (const producto of productos) {
        const registro = costos.get(producto.id_producto);

        if (!registro) {
            sinCosto.push({ id_producto: producto.id_producto, nombre: producto.nombre });
            continue;
        }

        const margen = margenPorcentaje(producto.precio, registro.costo);

        conCosto.push({
            id_producto: producto.id_producto,
            nombre: producto.nombre,
            categoria: producto.categoria,
            precio: redondear(producto.precio),
            margenPct: pct(margen),
            ...(descuento > 0
                ? { margenConDescuentoPct: pct(margenConDescuento(producto.precio, registro.costo, descuento)) }
                : {}),
            costoEstimado: Boolean(registro.estimado)
        });
    }

    conCosto.sort((a, b) => (a.margenPct ?? 0) - (b.margenPct ?? 0));

    const margenes = conCosto.map((p) => p.margenPct).filter((m) => m !== null);

    return {
        resumen: {
            productos: productos.length,
            conCosto: conCosto.length,
            sinCosto: sinCosto.length,
            conCostoEstimado: conCosto.filter((p) => p.costoEstimado).length,
            margenPromedioPct: margenes.length
                ? redondear(margenes.reduce((suma, m) => suma + m, 0) / margenes.length, 1)
                : null,
            descuentoSimuladoPct: descuento
        },
        menorMargen: conCosto.slice(0, limite),
        productosSinCosto: sinCosto.slice(0, 10)
    };
};

// ------------------------------------------------------------
// Resumen de ventas válidas
//   lineas: [{ pedido_id, id_producto, nombre, categoria, cantidad, subtotal, costo }]
//   (costo = costo ACTUAL del producto en ProductoCosto, o null si no está cargado)
// ------------------------------------------------------------

const acumular = (mapa, clave, base, linea) => {
    const registro = mapa.get(clave) || {
        ...base,
        unidades: 0,
        ingresos: 0,
        ingresosConCosto: 0,
        costoTotal: 0
    };

    const cantidad = Number(linea.cantidad) || 0;
    const subtotal = Number(linea.subtotal) || 0;

    registro.unidades += cantidad;
    registro.ingresos += subtotal;

    if (costoValido(linea.costo)) {
        registro.ingresosConCosto += subtotal;
        registro.costoTotal += Number(linea.costo) * cantidad;
    }

    mapa.set(clave, registro);
};

const margenDe = (registro) =>
    registro.ingresosConCosto > 0
        ? ((registro.ingresosConCosto - registro.costoTotal) / registro.ingresosConCosto) * 100
        : null;

// Deja solo cifras seguras (sin costo en pesos).
const publicar = ({ ingresosConCosto, costoTotal, ...registro }) => ({
    ...registro,
    ingresos: redondear(registro.ingresos),
    margenPct: pct(margenDe({ ...registro, ingresosConCosto, costoTotal }))
});

const resumirVentas = (lineas, { limite = 15 } = {}) => {
    const total = { unidades: 0, ingresos: 0, ingresosConCosto: 0, costoTotal: 0 };
    const pedidos = new Set();
    const porCategoria = new Map();
    const porProducto = new Map();

    for (const linea of lineas) {
        pedidos.add(linea.pedido_id);
        acumular(new Map([['t', total]]), 't', {}, linea); // reutiliza la lógica
        acumular(porCategoria, linea.categoria, { categoria: linea.categoria }, linea);
        acumular(
            porProducto,
            linea.id_producto,
            { id_producto: linea.id_producto, nombre: linea.nombre, categoria: linea.categoria },
            linea
        );
    }

    return {
        totales: {
            pedidos: pedidos.size,
            unidades: total.unidades,
            ingresos: redondear(total.ingresos),
            margenPct: pct(margenDe(total)),
            // % de los ingresos que tienen costo conocido: indica cuánto confiar en el margen.
            coberturaCostoPct: total.ingresos > 0 ? pct((total.ingresosConCosto / total.ingresos) * 100) : null
        },
        porCategoria: [...porCategoria.values()]
            .map(publicar)
            .sort((a, b) => b.ingresos - a.ingresos),
        productos: [...porProducto.values()]
            .map(publicar)
            .sort((a, b) => b.ingresos - a.ingresos)
            .slice(0, limite)
    };
};

// ------------------------------------------------------------
// Resumen del catálogo
//   productos: [{ id_producto, nombre, categoria, precio, precio_anterior }]
//   variantes: [{ id_producto, talla, color, stock }]
// ------------------------------------------------------------

const construirResumenCatalogo = ({ productos, variantes }) => {
    const variantesPorProducto = new Map();

    for (const variante of variantes) {
        const lista = variantesPorProducto.get(variante.id_producto) || [];
        lista.push(variante);
        variantesPorProducto.set(variante.id_producto, lista);
    }

    const categorias = new Map();

    for (const producto of productos) {
        const propias = variantesPorProducto.get(producto.id_producto) || [];
        const registro = categorias.get(producto.categoria) || {
            categoria: producto.categoria,
            productos: 0,
            precios: [],
            stockTotal: 0,
            productosSinStock: 0,
            enOferta: 0,
            tallas: new Set(),
            colores: new Map()
        };

        const stock = propias.reduce((suma, v) => suma + (Number(v.stock) || 0), 0);

        registro.productos += 1;
        registro.precios.push(Number(producto.precio) || 0);
        registro.stockTotal += stock;
        if (stock === 0) registro.productosSinStock += 1;
        if (Number(producto.precio_anterior) > Number(producto.precio)) registro.enOferta += 1;

        for (const variante of propias) {
            if (variante.talla) registro.tallas.add(variante.talla);
            if (variante.color) {
                registro.colores.set(variante.color, (registro.colores.get(variante.color) || 0) + 1);
            }
        }

        categorias.set(producto.categoria, registro);
    }

    const lista = [...categorias.values()]
        .map((c) => ({
            categoria: c.categoria,
            productos: c.productos,
            precioMinimo: redondear(Math.min(...c.precios)),
            precioMaximo: redondear(Math.max(...c.precios)),
            precioPromedio: redondear(c.precios.reduce((suma, p) => suma + p, 0) / c.precios.length),
            stockTotal: c.stockTotal,
            productosSinStock: c.productosSinStock,
            enOferta: c.enOferta,
            tallas: [...c.tallas].sort(),
            coloresPrincipales: [...c.colores.entries()]
                .sort((a, b) => b[1] - a[1])
                .slice(0, 6)
                .map(([color]) => color)
        }))
        .sort((a, b) => b.productos - a.productos);

    return {
        totalProductos: productos.length,
        totalCategorias: lista.length,
        productosSinVariantes: productos.filter((p) => !variantesPorProducto.has(p.id_producto)).length,
        categorias: lista
    };
};

// ------------------------------------------------------------
// Fichas de producto para escribir contenido o comparar precios
//   productos: [{ id_producto, nombre, categoria, descripcion, precio, precio_anterior,
//                 variantes: [{ talla, color, stock }] }]
// Solo datos públicos del catálogo (los mismos que ve un cliente).
// ------------------------------------------------------------

const normalizar = (texto) =>
    String(texto ?? '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();

const construirFichasProducto = ({ productos, consulta = '', limite = 5 }) => {
    const palabras = normalizar(consulta).split(/\s+/).filter(Boolean);

    const puntuar = (producto) => {
        if (palabras.length === 0) return 1;

        const nombre = normalizar(producto.nombre);
        const categoria = normalizar(producto.categoria);
        let puntos = 0;

        for (const palabra of palabras) {
            if (nombre.includes(palabra)) puntos += 2;
            else if (categoria.includes(palabra)) puntos += 1;
            else return 0; // Todas las palabras deben aparecer.
        }

        return puntos;
    };

    const stockDe = (producto) =>
        (producto.variantes || []).reduce((suma, v) => suma + (Number(v.stock) || 0), 0);

    const coincidencias = productos
        .map((producto) => ({ producto, puntos: puntuar(producto) }))
        .filter((c) => c.puntos > 0)
        .sort((a, b) => b.puntos - a.puntos || stockDe(b.producto) - stockDe(a.producto));

    const fichas = coincidencias.slice(0, limite).map(({ producto }) => {
        const disponibles = (producto.variantes || []).filter((v) => Number(v.stock) > 0);
        const unicos = (campo) => [...new Set(disponibles.map((v) => v[campo]).filter(Boolean))].sort();
        const descripcion = String(producto.descripcion ?? '').trim();

        return {
            nombre: producto.nombre,
            categoria: producto.categoria,
            descripcion: descripcion ? descripcion.slice(0, 240) : null,
            precio: redondear(producto.precio),
            precioAnterior:
                Number(producto.precio_anterior) > Number(producto.precio)
                    ? redondear(producto.precio_anterior)
                    : null,
            tallasDisponibles: unicos('talla'),
            coloresDisponibles: unicos('color'),
            hayStock: disponibles.length > 0
        };
    });

    return {
        encontrados: coincidencias.length,
        productos: fichas,
        nota:
            fichas.length === 0
                ? 'No hay productos con ese nombre o categoría. Prueba con otra palabra o pregunta cuál producto quiere.'
                : null
    };
};

module.exports = {
    construirFichasProducto,
    ritmoDiario,
    diasDeStock,
    cantidadAReponer,
    margenPorcentaje,
    margenConDescuento,
    clasificarUrgencia,
    margenesPorProducto,
    construirReposicion,
    construirEstancados,
    construirMargenes,
    resumirVentas,
    construirResumenCatalogo
};
