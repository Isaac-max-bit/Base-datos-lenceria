const { obtenerSupabaseAdmin } = require('../../config/supabaseAdmin');

// ============================================================
// PEDIDOS (PANEL ADMINISTRATIVO)
// Listado completo, detalle y cambio de estado. Al cancelar un
// pedido se devuelve el stock que descontó la confirmación.
// ============================================================

const ESTADOS = ['PENDIENTE', 'EN CAMINO', 'ENTREGADO', 'CANCELADO'];

const MENSAJES = {
    sinServiceRole:
        'Falta SUPABASE_SERVICE_ROLE_KEY en el .env del backend.',
    estadoInvalido: `El estado debe ser uno de: ${ESTADOS.join(', ')}`,
    noExiste: 'El pedido no existe',
    cancelado: 'Un pedido cancelado ya no puede cambiar de estado',
    entregado: 'Un pedido entregado solo puede quedar como entregado'
};

const fallo = (mensaje, tipo = 'validacion') => ({ error: mensaje, tipo });
const unico = (valor) => (Array.isArray(valor) ? valor[0] ?? null : valor ?? null);

const CAMPOS = `
    id_pedido, fecha, total, usuario_id, id_estado,
    Usuario ( nombre, email, telefono, direccion ),
    EstadoPedido ( nombre ),
    DetallePedido (
        id_detalle, cantidad, precio_unitario, subtotal,
        VarianteProducto (
            id_variante, talla, color,
            Producto ( id_producto, nombre )
        )
    )
`;

const formatear = (pedido) => {
    const usuario = unico(pedido.Usuario);
    const items = (pedido.DetallePedido || []).map((detalle) => {
        const variante = unico(detalle.VarianteProducto);
        const producto = unico(variante?.Producto);

        return {
            id_detalle: detalle.id_detalle,
            nombre: producto?.nombre ?? 'Producto',
            talla: variante?.talla ?? null,
            color: variante?.color ?? null,
            cantidad: detalle.cantidad,
            precio_unitario: Number(detalle.precio_unitario) || 0,
            subtotal: Number(detalle.subtotal) || 0
        };
    });

    return {
        id_pedido: pedido.id_pedido,
        fecha: pedido.fecha,
        total: Number(pedido.total) || 0,
        id_estado: pedido.id_estado ?? null,
        estado: unico(pedido.EstadoPedido)?.nombre ?? null,
        cliente: {
            id_usuario: pedido.usuario_id,
            nombre: usuario?.nombre ?? null,
            email: usuario?.email ?? null,
            telefono: usuario?.telefono ?? null,
            direccion: usuario?.direccion ?? null
        },
        items,
        cantidad: items.reduce((suma, item) => suma + (Number(item.cantidad) || 0), 0)
    };
};

const listar = async () => {
    const admin = obtenerSupabaseAdmin();
    if (!admin) return fallo(MENSAJES.sinServiceRole, 'servidor');

    const { data, error } = await admin
        .from('Pedido')
        .select(CAMPOS)
        .order('fecha', { ascending: false })
        .order('id_pedido', { ascending: false })
        .limit(500);

    if (error) throw error;
    return (data || []).map(formatear);
};

// Devuelve al inventario lo que descontó la confirmación del pedido.
const devolverStock = async (admin, items) => {
    const productos = new Set();

    for (const detalle of items) {
        const variante = unico(detalle.VarianteProducto);
        if (!variante) continue;

        const { data: actual, error: errorLectura } = await admin
            .from('VarianteProducto')
            .select('stock, producto_id')
            .eq('id_variante', variante.id_variante)
            .maybeSingle();

        if (errorLectura) throw errorLectura;
        if (!actual) continue;

        const { error } = await admin
            .from('VarianteProducto')
            .update({ stock: (Number(actual.stock) || 0) + Number(detalle.cantidad) })
            .eq('id_variante', variante.id_variante);

        if (error) throw error;
        productos.add(actual.producto_id);
    }

    for (const productoId of productos) {
        const { data: variantes, error } = await admin
            .from('VarianteProducto')
            .select('stock')
            .eq('producto_id', productoId);

        if (error) throw error;

        const stockTotal = (variantes || []).reduce(
            (suma, v) => suma + (Number(v.stock) || 0),
            0
        );

        const { error: errorProducto } = await admin
            .from('Producto')
            .update({ stock: stockTotal })
            .eq('id_producto', productoId);

        if (errorProducto) throw errorProducto;
    }
};

const cambiarEstado = async (id, nombreEstado) => {
    const admin = obtenerSupabaseAdmin();
    if (!admin) return fallo(MENSAJES.sinServiceRole, 'servidor');

    const estado = String(nombreEstado || '').trim().toUpperCase();
    if (!ESTADOS.includes(estado)) return fallo(MENSAJES.estadoInvalido);

    const { data: pedido, error: errorPedido } = await admin
        .from('Pedido')
        .select(CAMPOS)
        .eq('id_pedido', id)
        .maybeSingle();

    if (errorPedido) throw errorPedido;
    if (!pedido) return fallo(MENSAJES.noExiste, 'no_encontrado');

    const actual = unico(pedido.EstadoPedido)?.nombre;

    if (actual === estado) return formatear(pedido);
    if (actual === 'CANCELADO') return fallo(MENSAJES.cancelado, 'conflicto');
    if (actual === 'ENTREGADO') return fallo(MENSAJES.entregado, 'conflicto');

    const { data: fila, error: errorEstado } = await admin
        .from('EstadoPedido')
        .select('id_estado')
        .eq('nombre', estado)
        .maybeSingle();

    if (errorEstado) throw errorEstado;
    if (!fila) return fallo(MENSAJES.estadoInvalido);

    const { error } = await admin
        .from('Pedido')
        .update({ id_estado: fila.id_estado })
        .eq('id_pedido', id);

    if (error) throw error;

    if (estado === 'CANCELADO') {
        await devolverStock(admin, pedido.DetallePedido || []);
    }

    return formatear({
        ...pedido,
        id_estado: fila.id_estado,
        EstadoPedido: { nombre: estado }
    });
};

module.exports = { listar, cambiarEstado, ESTADOS };
