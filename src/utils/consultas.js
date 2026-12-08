const supabaseAdmin = require('../../config/supabaseAdmin');

// ============================================================
// UTILIDADES COMPARTIDAS PARA CONSULTAS DE SOLO LECTURA
// Las usan el dashboard y las herramientas de datos del asistente.
// Se llama a supabaseAdmin.obtenerSupabaseAdmin() en cada consulta (no se
// guarda la referencia) para poder reemplazarlo en las pruebas.
// ============================================================

const ZONA_HORARIA = 'America/Bogota';
const DESFASE_COLOMBIA = '-05:00'; // Colombia no usa horario de verano.
const TAMANO_PAGINA = 1000; // Supabase devuelve máximo 1000 filas por consulta.
const MS_POR_DIA = 24 * 60 * 60 * 1000;

const NOMBRE_ESTADO_CANCELADO = 'CANCELADO';
const ID_ESTADO_CANCELADO_RESPALDO = 4; // Si no se puede leer EstadoPedido.

const MENSAJE_SIN_SERVICE_ROLE =
    'Falta SUPABASE_SERVICE_ROLE_KEY en el .env del backend. Sin ella no se puede consultar la información.';

const fallo = (mensaje, tipo = 'validacion') => ({ error: mensaje, tipo });

// Entrega el cliente admin a cada consulta o devuelve el error estándar.
const conAdmin = (consulta) => async (...args) => {
    const admin = supabaseAdmin.obtenerSupabaseAdmin();
    if (!admin) return fallo(MENSAJE_SIN_SERVICE_ROLE, 'servidor');

    return consulta(admin, ...args);
};

const redondear = (valor, decimales = 2) => {
    const factor = 10 ** decimales;
    return Math.round((Number(valor) || 0) * factor) / factor;
};

// Un embed de Supabase puede llegar como objeto o como arreglo de un elemento.
const unico = (valor) => (Array.isArray(valor) ? valor[0] ?? null : valor ?? null);

// Fecha (YYYY-MM-DD) según la zona horaria de la tienda.
const formatoDia = new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONA_HORARIA,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
});

const claveDia = (fecha) => formatoDia.format(new Date(fecha));

const hoyColombia = () => claveDia(Date.now());

// Fecha YYYY-MM-DD de N días antes de otra fecha YYYY-MM-DD.
const restarDias = (fecha, dias) =>
    claveDia(Date.parse(`${fecha}T12:00:00${DESFASE_COLOMBIA}`) - dias * MS_POR_DIA);

// Rango de los últimos N días (incluye hoy), como fechas YYYY-MM-DD.
const rangoUltimosDias = (dias) => ({
    desde: claveDia(Date.now() - (dias - 1) * MS_POR_DIA),
    hasta: hoyColombia()
});

// Cantidad de días de calendario entre dos fechas YYYY-MM-DD.
const diasEntreFechas = (desde, hasta) =>
    Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / MS_POR_DIA);

// Lee todas las filas de una consulta paginando de 1000 en 1000.
// La consulta debe tener un .order() estable.
const leerTodo = async (construirConsulta) => {
    const filas = [];

    for (let desde = 0; ; desde += TAMANO_PAGINA) {
        const { data, error } = await construirConsulta().range(
            desde,
            desde + TAMANO_PAGINA - 1
        );

        if (error) throw error;

        filas.push(...(data || []));
        if (!data || data.length < TAMANO_PAGINA) break;
    }

    return filas;
};

// Limita una consulta por fecha. desde / hasta: "YYYY-MM-DD" en hora de Colombia.
// "columna" puede ser de una tabla relacionada, p. ej. "Pedido.fecha".
const aplicarRango = (consulta, columna, desde = null, hasta = null) => {
    let resultado = consulta;

    if (desde) resultado = resultado.gte(columna, `${desde}T00:00:00${DESFASE_COLOMBIA}`);
    if (hasta) resultado = resultado.lte(columna, `${hasta}T23:59:59.999${DESFASE_COLOMBIA}`);

    return resultado;
};

// Id del estado CANCELADO. Se busca por nombre (como hace el resto del
// backend) porque los ids de EstadoPedido los genera la base. Solo se
// guarda en memoria cuando se leyó de verdad.
let idCancelado = null;

const obtenerIdCancelado = async (admin) => {
    if (idCancelado !== null) return idCancelado;

    try {
        const { data, error } = await admin
            .from('EstadoPedido')
            .select('id_estado')
            .eq('nombre', NOMBRE_ESTADO_CANCELADO)
            .maybeSingle();

        if (!error && data?.id_estado != null) {
            idCancelado = Number(data.id_estado);
            return idCancelado;
        }
    } catch {
        // Se usa el valor de respaldo.
    }

    return ID_ESTADO_CANCELADO_RESPALDO;
};

const reiniciarCacheEstados = () => {
    idCancelado = null;
};

// Las ventas válidas excluyen los pedidos cancelados.
// "prefijo" sirve para columnas de una tabla relacionada: "Pedido.".
const soloVentasValidas = (consulta, idEstadoCancelado, prefijo = '') =>
    consulta.neq(`${prefijo}id_estado`, idEstadoCancelado);

module.exports = {
    ZONA_HORARIA,
    DESFASE_COLOMBIA,
    TAMANO_PAGINA,
    MS_POR_DIA,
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
    reiniciarCacheEstados,
    soloVentasValidas
};
