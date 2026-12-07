const { obtenerSupabaseAdmin } = require('../../config/supabaseAdmin');
const demo = require('./pedidoDemo.servicio');

// ============================================================
// SEGUIMIENTO DE PEDIDOS
// Devuelve el estado actual y la línea de tiempo (fecha y hora de
// cada paso). Si el servidor se reinició, estima los tiempos a
// partir de Pedido.fecha para que la demo siga viéndose completa.
// ============================================================

const ORDEN = ['PENDIENTE', 'EN CAMINO', 'ENTREGADO'];
const PRIORIDAD = {
    PENDIENTE: 0,
    'EN CAMINO': 1,
    ENTREGADO: 2,
    CANCELADO: 3
};

const unico = (valor) =>
    Array.isArray(valor) ? valor[0] ?? null : valor ?? null;

const sumarSegundos = (fecha, segundos) =>
    new Date(new Date(fecha).getTime() + segundos * 1000).toISOString();

const construirEventos = ({ idPedido, fecha, estado }) => {
    const guardados = demo.eventosDe(idPedido);

    const eventos =
        guardados && guardados.length > 0
            ? [...guardados]
            : [{ estado: 'PENDIENTE', fecha }];

    const agregar = (nombre, cuando) => {
        if (!eventos.some((evento) => evento.estado === nombre)) {
            eventos.push({ estado: nombre, fecha: cuando });
        }
    };

    // Completa los pasos que falten según el estado actual. Así el
    // seguimiento también refleja los cambios hechos desde el admin.
    const indice = ORDEN.indexOf(estado);

    if (indice >= 1) {
        agregar(
            'EN CAMINO',
            sumarSegundos(fecha, Math.round(demo.SEGUNDOS * 0.5))
        );
    }

    if (indice >= 2) {
        agregar('ENTREGADO', sumarSegundos(fecha, demo.SEGUNDOS));
    }

    if (estado === 'CANCELADO') {
        agregar('CANCELADO', null);
    }

    return eventos.sort(
        (a, b) => (PRIORIDAD[a.estado] ?? 9) - (PRIORIDAD[b.estado] ?? 9)
    );
};

const obtener = async (idPedido) => {
    const admin = obtenerSupabaseAdmin();
    if (!admin) {
        return {
            error: 'Falta SUPABASE_SERVICE_ROLE_KEY en el .env del backend.',
            tipo: 'servidor'
        };
    }

    const { data, error } = await admin
        .from('Pedido')
        .select('id_pedido, fecha, id_estado, EstadoPedido ( nombre )')
        .eq('id_pedido', idPedido)
        .maybeSingle();

    if (error) throw error;
    if (!data) return { error: 'El pedido no existe', tipo: 'no_encontrado' };

    const estado = unico(data.EstadoPedido)?.nombre ?? null;

    return {
        id_pedido: data.id_pedido,
        fecha: data.fecha,
        id_estado: data.id_estado ?? null,
        estado,
        seguimiento: construirEventos({
            idPedido: data.id_pedido,
            fecha: data.fecha,
            estado
        })
    };
};

module.exports = { obtener, construirEventos };
