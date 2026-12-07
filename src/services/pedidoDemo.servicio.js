const { obtenerSupabaseAdmin } = require('../../config/supabaseAdmin');

// ============================================================
// DEMO DE ESTADOS DE PEDIDO
// Para la presentación, cada pedido nuevo avanza solo:
//   PENDIENTE -> EN CAMINO -> ENTREGADO (a los 10 segundos).
// El avance se guarda en la base de datos, así que el panel admin
// y el seguimiento del cliente ven el mismo estado.
//
// Se puede desactivar con PEDIDOS_DEMO_AUTO=0 y ajustar el tiempo
// con PEDIDOS_DEMO_SEGUNDOS (por defecto 10).
// ============================================================

const ACTIVO = String(process.env.PEDIDOS_DEMO_AUTO ?? '1') !== '0';
const SEGUNDOS = Math.max(2, Number(process.env.PEDIDOS_DEMO_SEGUNDOS) || 10);

const PASOS = [
    { estado: 'EN CAMINO', espera: Math.round(SEGUNDOS * 1000 * 0.5) },
    { estado: 'ENTREGADO', espera: SEGUNDOS * 1000 }
];

const unico = (valor) =>
    Array.isArray(valor) ? valor[0] ?? null : valor ?? null;

// Eventos en memoria por pedido. Si el servidor reinicia se pierden,
// pero el seguimiento tiene un respaldo calculado desde Pedido.fecha.
const eventos = new Map();

const registrarEvento = (idPedido, estado, fecha = new Date().toISOString()) => {
    const lista = eventos.get(idPedido) || [];

    // No duplicar el mismo estado.
    if (lista.some((evento) => evento.estado === estado)) return;

    lista.push({ estado, fecha });
    eventos.set(idPedido, lista);

    // Evitar que el mapa crezca sin límite durante una demo larga.
    if (eventos.size > 500) {
        const primero = eventos.keys().next().value;
        if (primero !== undefined && primero !== idPedido) eventos.delete(primero);
    }
};

const fijarEstado = async (idPedido, estado) => {
    const admin = obtenerSupabaseAdmin();
    if (!admin) return false;

    const { data: pedido, error } = await admin
        .from('Pedido')
        .select('id_estado, EstadoPedido ( nombre )')
        .eq('id_pedido', idPedido)
        .maybeSingle();

    if (error || !pedido) return false;

    const actual = unico(pedido.EstadoPedido)?.nombre;

    if (actual === estado) {
        registrarEvento(idPedido, estado);
        return true;
    }

    // No pisar un pedido cancelado ni devolver uno ya entregado.
    if (!['PENDIENTE', 'EN CAMINO'].includes(actual)) return false;

    const { data: fila, error: errorEstado } = await admin
        .from('EstadoPedido')
        .select('id_estado')
        .eq('nombre', estado)
        .maybeSingle();

    if (errorEstado || !fila) return false;

    const { error: errorUpdate } = await admin
        .from('Pedido')
        .update({ id_estado: fila.id_estado })
        .eq('id_pedido', idPedido);

    if (errorUpdate) return false;

    registrarEvento(idPedido, estado);
    return true;
};

// Registra el pedido y programa los cambios de estado. Se llama al
// confirmar una compra con sesión.
const programar = (idPedido, fecha) => {
    if (!idPedido) return;

    registrarEvento(
        idPedido,
        'PENDIENTE',
        fecha || new Date().toISOString()
    );

    if (!ACTIVO) return;

    for (const paso of PASOS) {
        const temporizador = setTimeout(() => {
            fijarEstado(idPedido, paso.estado).catch(() => {});
        }, paso.espera);

        // No mantener vivo el proceso solo por la demo.
        if (typeof temporizador.unref === 'function') temporizador.unref();
    }
};

const eventosDe = (idPedido) => eventos.get(idPedido) || null;

module.exports = {
    programar,
    fijarEstado,
    eventosDe,
    ACTIVO,
    SEGUNDOS
};
