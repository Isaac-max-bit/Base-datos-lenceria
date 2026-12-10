const {
    fallo,
    conAdmin,
    redondear,
    unico,
    claveDia,
    hoyColombia,
    rangoUltimosDias,
    restarDias,
    diasEntreFechas,
    leerTodo,
    aplicarRango,
    obtenerIdCancelado,
    soloVentasValidas
} = require('../utils/consultas');
const calculos = require('../utils/calculosAsistente');
const { estaVigente } = require('./descuento.servicio');

// ============================================================
// HERRAMIENTAS DE DATOS DEL ASISTENTE
// El modelo NUNCA consulta la base de datos: solo pide estas funciones, que
// ejecuta el backend y que devuelven resúmenes compactos.
//
// Reglas:
//   - Solo lectura.
//   - Las ventas no cuentan los pedidos CANCELADOS.
//   - Nunca devuelven datos personales de clientes ni costos en pesos
//     (el margen sale como porcentaje).
//   - Tope de filas por respuesta para gastar pocos tokens.
// Requieren la tabla ProductoCosto (un costo por producto).
// ============================================================

const MENSAJE_ERROR_COSTOS =
    'No se pudo leer la tabla ProductoCosto en Supabase.';

const CODIGOS_FALTA_ESTRUCTURA = ['42P01', '42703', 'PGRST204', 'PGRST205'];

const esFaltaDeEstructura = (error) =>
    CODIGOS_FALTA_ESTRUCTURA.includes(error?.code);

// Convierte un error de estructura de la base en un mensaje claro.
const traducir = (consulta) => async (...args) => {
    try {
        return await consulta(...args);
    } catch (error) {
        if (esFaltaDeEstructura(error)) return fallo(MENSAJE_ERROR_COSTOS, 'servidor');
        throw error;
    }
};

const herramienta = (consulta) => conAdmin(traducir(consulta));

const metadatos = () => ({ zonaHoraria: 'America/Bogota', fechaConsulta: new Date().toISOString() });

// ------------------------------------------------------------
// Lecturas
// ------------------------------------------------------------

const leerProductos = async (admin) => {
    const filas = await leerTodo(() =>
        admin
            .from('Producto')
            .select('id_producto, nombre, precio, precio_anterior, TipoProducto ( nombre )')
            .order('id_producto', { ascending: true })
    );

    return filas.map((fila) => ({
        id_producto: fila.id_producto,
        nombre: fila.nombre,
        categoria: unico(fila.TipoProducto)?.nombre ?? 'Sin categoría',
        precio: Number(fila.precio) || 0,
        precio_anterior: fila.precio_anterior ?? null
    }));
};

// Solo se usa el stock de VarianteProducto (el de Producto es un total derivado).
const leerVariantes = async (admin) => {
    const filas = await leerTodo(() =>
        admin
            .from('VarianteProducto')
            .select(`
                id_variante, talla, color, stock, producto_id,
                Producto ( id_producto, nombre, precio, precio_anterior, TipoProducto ( nombre ) )
            `)
            .order('id_variante', { ascending: true })
    );

    return filas
        .map((fila) => {
            const producto = unico(fila.Producto);
            if (!producto) return null;

            return {
                id_variante: fila.id_variante,
                id_producto: producto.id_producto,
                nombre: producto.nombre,
                categoria: unico(producto.TipoProducto)?.nombre ?? 'Sin categoría',
                talla: fila.talla,
                color: fila.color,
                stock: Number(fila.stock) || 0,
                precio: Number(producto.precio) || 0
            };
        })
        .filter(Boolean);
};

// Map(id_producto -> { costo, estimado }). Si la tabla no existe devuelve un Map vacío.
const leerCostos = async (admin) => {
    const { data, error } = await admin
        .from('ProductoCosto')
        .select('producto_id, costo, es_estimado');

    if (error) {
        if (esFaltaDeEstructura(error)) return new Map();
        throw error;
    }

    return new Map(
        (data || []).map((fila) => [
            fila.producto_id,
            { costo: Number(fila.costo), estimado: Boolean(fila.es_estimado) }
        ])
    );
};

// Líneas vendidas (pedidos no cancelados), con su producto.
const leerLineasVenta = (admin, idCancelado, desde, hasta) =>
    leerTodo(() =>
        aplicarRango(
            soloVentasValidas(
                admin.from('DetallePedido').select(`
                    id_detalle, pedido_id, cantidad, subtotal,
                    Pedido!inner ( fecha, id_estado ),
                    VarianteProducto (
                        Producto ( id_producto, nombre, TipoProducto ( nombre ) )
                    )
                `),
                idCancelado,
                'Pedido.'
            ),
            'Pedido.fecha',
            desde,
            hasta
        ).order('id_detalle', { ascending: true })
    );

// Versión liviana para inventario: solo qué variante se vendió, cuánto y cuándo.
const leerVentasCompactas = (admin, idCancelado, desde, hasta) =>
    leerTodo(() =>
        aplicarRango(
            soloVentasValidas(
                admin.from('DetallePedido').select(`
                    id_detalle, pedido_id, variante_id, cantidad,
                    Pedido!inner ( fecha, id_estado )
                `),
                idCancelado,
                'Pedido.'
            ),
            'Pedido.fecha',
            desde,
            hasta
        ).order('id_detalle', { ascending: true })
    );

// ------------------------------------------------------------
// 1. resumen_catalogo
// ------------------------------------------------------------

const resumenCatalogo = herramienta(async (admin) => {
    const [productos, variantes] = await Promise.all([leerProductos(admin), leerVariantes(admin)]);

    return {
        ...calculos.construirResumenCatalogo({ productos, variantes }),
        ...metadatos()
    };
});

// ------------------------------------------------------------
// 2. ventas_resumen(desde, hasta)  — por defecto, los últimos 30 días
// ------------------------------------------------------------

const ventasResumen = herramienta(async (admin, desde = null, hasta = null) => {
    const fin = hasta ?? hoyColombia();
    const inicio = desde ?? restarDias(fin, 29);

    const idCancelado = await obtenerIdCancelado(admin);
    const [filas, costos] = await Promise.all([
        leerLineasVenta(admin, idCancelado, inicio, fin),
        leerCostos(admin)
    ]);

    const lineas = filas
        .map((fila) => {
            const producto = unico(unico(fila.VarianteProducto)?.Producto);
            if (!producto) return null;

            return {
                pedido_id: fila.pedido_id,
                id_producto: producto.id_producto,
                nombre: producto.nombre,
                categoria: unico(producto.TipoProducto)?.nombre ?? 'Sin categoría',
                cantidad: fila.cantidad,
                subtotal: fila.subtotal,
                // Costo actual del producto: el margen es el de hoy, no el de la fecha de venta.
                costo: costos.get(producto.id_producto)?.costo ?? null
            };
        })
        .filter(Boolean);

    return {
        periodo: { desde: inicio, hasta: fin, dias: diasEntreFechas(inicio, fin) + 1 },
        incluyeCancelados: false,
        ...calculos.resumirVentas(lineas),
        ...metadatos()
    };
});

// ------------------------------------------------------------
// Ventas por producto y por variante dentro de una ventana
// ------------------------------------------------------------

const indexarVentas = (ventas, variantes, desdeVentana) => {
    const productoDe = new Map(variantes.map((v) => [v.id_variante, v.id_producto]));

    const porVariante = new Map();
    const porProducto = new Map();
    const pedidos = new Set();

    for (const venta of ventas) {
        const fecha = claveDia(unico(venta.Pedido).fecha);
        const cantidad = Number(venta.cantidad) || 0;
        const idProducto = productoDe.get(venta.variante_id);
        const enVentana = fecha >= desdeVentana;

        if (enVentana) {
            porVariante.set(venta.variante_id, (porVariante.get(venta.variante_id) || 0) + cantidad);
            pedidos.add(venta.pedido_id);
        }

        if (idProducto === undefined) continue;

        const registro = porProducto.get(idProducto) || { unidadesPeriodo: 0, ultimaVenta: null };
        if (enVentana) registro.unidadesPeriodo += cantidad;
        if (!registro.ultimaVenta || fecha > registro.ultimaVenta) registro.ultimaVenta = fecha;
        porProducto.set(idProducto, registro);
    }

    return { porVariante, porProducto, pedidosEnVentana: pedidos.size };
};

// ------------------------------------------------------------
// 3. inventario_estancados(dias)
// ------------------------------------------------------------

const inventarioEstancados = herramienta(async (admin, dias = 30) => {
    const hoy = hoyColombia();
    const idCancelado = await obtenerIdCancelado(admin);

    const [variantes, costos, ventas] = await Promise.all([
        leerVariantes(admin),
        leerCostos(admin),
        // Todo el historial: hace falta para saber cuándo fue la última venta.
        leerVentasCompactas(admin, idCancelado, null, null)
    ]);

    const { porProducto } = indexarVentas(ventas, variantes, rangoUltimosDias(dias).desde);

    return {
        ...calculos.construirEstancados({
            variantes,
            ventasPorProducto: porProducto,
            hoy,
            dias,
            margenes: calculos.margenesPorProducto(
                [...new Map(variantes.map((v) => [v.id_producto, v])).values()],
                costos
            )
        }),
        ...metadatos()
    };
});

// ------------------------------------------------------------
// 4. inventario_reposicion(dias, objetivo)
// ------------------------------------------------------------

const inventarioReposicion = herramienta(async (admin, dias = 30, objetivo = 30) => {
    const idCancelado = await obtenerIdCancelado(admin);
    const { desde, hasta } = rangoUltimosDias(dias);

    const [variantes, costos, ventas] = await Promise.all([
        leerVariantes(admin),
        leerCostos(admin),
        leerVentasCompactas(admin, idCancelado, desde, hasta)
    ]);

    const { porVariante, pedidosEnVentana } = indexarVentas(ventas, variantes, desde);

    return {
        ...calculos.construirReposicion({
            variantes,
            ventasPorVariante: porVariante,
            diasVentana: dias,
            diasObjetivo: objetivo,
            pedidosEnPeriodo: pedidosEnVentana,
            margenes: calculos.margenesPorProducto(
                [...new Map(variantes.map((v) => [v.id_producto, v])).values()],
                costos
            )
        }),
        ...metadatos()
    };
});

// ------------------------------------------------------------
// 5. margen_por_producto(descuento, limite)
// ------------------------------------------------------------

const margenPorProducto = herramienta(async (admin, descuento = 0, limite = 20) => {
    const [productos, costos] = await Promise.all([leerProductos(admin), leerCostos(admin)]);

    return {
        ...calculos.construirMargenes({ productos, costos, descuento, limite }),
        aviso:
            costos.size === 0
                ? 'Todavía no hay costos de productos cargados, por eso no se puede calcular el margen. La persona puede cargarlos al editar cada producto en el panel de administración.'
                : null,
        ...metadatos()
    };
});

// ------------------------------------------------------------
// 6. descuentos_activos()
// ------------------------------------------------------------

const descuentosActivos = herramienta(async (admin) => {
    const { data, error } = await admin
        .from('Descuento')
        .select('codigo, descripcion, tipo, valor, minimo_compra, usos_maximos, usos, fecha_inicio, fecha_fin, activo')
        .eq('activo', true)
        .order('creado_en', { ascending: false });

    if (error) throw error;

    const ahora = Date.now();

    const vigentes = (data || [])
        .filter((descuento) => estaVigente(descuento, ahora))
        .map((descuento) => ({
            codigo: descuento.codigo,
            descripcion: descuento.descripcion,
            tipo: descuento.tipo,
            valor: Number(descuento.valor),
            compraMinima: redondear(descuento.minimo_compra),
            usosRestantes:
                descuento.usos_maximos == null
                    ? null
                    : Math.max(0, Number(descuento.usos_maximos) - Number(descuento.usos)),
            vigenteHasta: descuento.fecha_fin
        }));

    return { total: vigentes.length, descuentos: vigentes.slice(0, 20), ...metadatos() };
});

// ------------------------------------------------------------
// 7. buscar_productos(consulta, limite) — ficha pública de productos
// ------------------------------------------------------------

const buscarProductos = herramienta(async (admin, consulta = '', limite = 5) => {
    const filas = await leerTodo(() =>
        admin
            .from('Producto')
            .select(`
                id_producto, nombre, descripcion, precio, precio_anterior,
                TipoProducto ( nombre ),
                VarianteProducto ( talla, color, stock )
            `)
            .order('id_producto', { ascending: true })
    );

    const productos = filas.map((fila) => ({
        id_producto: fila.id_producto,
        nombre: fila.nombre,
        categoria: unico(fila.TipoProducto)?.nombre ?? 'Sin categoría',
        descripcion: fila.descripcion,
        precio: fila.precio,
        precio_anterior: fila.precio_anterior,
        variantes: fila.VarianteProducto || []
    }));

    return { ...calculos.construirFichasProducto({ productos, consulta, limite }), ...metadatos() };
});

module.exports = {
    buscarProductos,
    resumenCatalogo,
    ventasResumen,
    inventarioEstancados,
    inventarioReposicion,
    margenPorProducto,
    descuentosActivos,
    MENSAJE_ERROR_COSTOS
};
