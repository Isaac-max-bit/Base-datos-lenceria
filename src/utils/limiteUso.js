// ============================================================
// LÍMITE DE MENSAJES DEL ASISTENTE POR USUARIO Y POR HORA
// Protege la cuota diaria del proveedor. Vive en memoria: si el servidor
// se reinicia, el contador empieza de nuevo (aceptable para un solo proceso).
// ============================================================

const VENTANA_MS = 60 * 60 * 1000;

const maximoPorHora = () => {
    const valor = Number(process.env.ASISTENTE_MAX_MENSAJES_HORA);
    return Number.isInteger(valor) && valor > 0 ? valor : 10;
};

const registros = new Map(); // id_usuario -> [marcas de tiempo]

// Registra un mensaje. Devuelve { permitido, reintentarEnSegundos }.
const registrar = (idUsuario, ahora = Date.now()) => {
    const limite = maximoPorHora();
    const recientes = (registros.get(idUsuario) || []).filter((t) => ahora - t < VENTANA_MS);

    if (recientes.length >= limite) {
        registros.set(idUsuario, recientes);
        const liberaEn = recientes[0] + VENTANA_MS - ahora;
        return { permitido: false, reintentarEnSegundos: Math.ceil(liberaEn / 1000) };
    }

    recientes.push(ahora);
    registros.set(idUsuario, recientes);
    return { permitido: true, reintentarEnSegundos: 0 };
};

const reiniciar = () => registros.clear();

module.exports = { registrar, reiniciar, maximoPorHora };