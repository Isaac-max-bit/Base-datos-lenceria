// ============================================================
// CONTROLADOR DEL CHAT DEL ASISTENTE
// Protegido por autenticar + requiereRol('admin') en asistente.route.js.
// ============================================================

const asistente = require('../services/asistente.servicio');
const { MODOS } = require('../utils/asistentePrompts');
const limiteUso = require('../utils/limiteUso');

const MAX_CARACTERES_MENSAJE = 1000;
const MAX_MENSAJES_HISTORIAL = 6;
const MAX_CARACTERES_HISTORIAL = 2000;

// Valida y limpia el historial que envía el panel: solo texto de usuario y asistente.
const leerHistorial = (historial) => {
    if (historial === undefined) return { historial: [] };
    if (!Array.isArray(historial)) return { error: 'El historial debe ser una lista' };

    const limpio = historial
        .slice(-MAX_MENSAJES_HISTORIAL)
        .filter((item) => item && (item.rol === 'usuario' || item.rol === 'asistente'))
        .map((item) => ({
            role: item.rol === 'usuario' ? 'user' : 'assistant',
            content: String(item.texto ?? '').slice(0, MAX_CARACTERES_HISTORIAL)
        }))
        .filter((item) => item.content.trim() !== '');

    return { historial: limpio };
};

const mensajeDeError = (error) => {
    switch (error?.tipo) {
        case 'limite':
            return { estado: 429, mensaje: error.message };
        case 'solicitud':
            return { estado: 400, mensaje: error.message };
        case 'no_configurado':
            return { estado: 503, mensaje: error.message };
        default:
            return { estado: 503, mensaje: error?.message || 'El asistente no está disponible.' };
    }
};

// POST /api/asistente/chat   { mensaje, modo, historial? }
const chat = async (req, res) => {
    const cuerpo = req.body || {};

    const modo = cuerpo.modo;
    if (!MODOS.includes(modo)) {
        return res.status(400).json({ success: false, mensaje: 'El modo debe ser uno de: ' + MODOS.join(', ') });
    }

    const mensaje = typeof cuerpo.mensaje === 'string' ? cuerpo.mensaje.trim() : '';
    if (!mensaje || mensaje.length > MAX_CARACTERES_MENSAJE) {
        return res.status(400).json({
            success: false,
            mensaje: `El mensaje debe tener entre 1 y ${MAX_CARACTERES_MENSAJE} caracteres`
        });
    }

    const leido = leerHistorial(cuerpo.historial);
    if (leido.error) return res.status(400).json({ success: false, mensaje: leido.error });

    // El límite cuenta cada intento, también los que fallen: protege la cuota.
    const control = limiteUso.registrar(req.usuario.id_usuario);
    if (!control.permitido) {
        return res.status(429).json({
            success: false,
            mensaje: `Llegaste al límite de mensajes por hora. Intenta de nuevo en ${Math.ceil(
                control.reintentarEnSegundos / 60
            )} min.`,
            reintentarEnSegundos: control.reintentarEnSegundos
        });
    }

    try {
        const resultado = await asistente.ejecutarAsistente({
            mensaje,
            modo,
            historial: leido.historial
        });

        const cuota = await asistente.obtenerCuota();

        return res.status(200).json({ success: true, ...resultado, cuota });
    } catch (error) {
        if (!(error instanceof asistente.ErrorAsistente)) {
            console.error('Error inesperado en el asistente:', error);
        } else {
            console.error(`Asistente (${error.tipo}):`, error.detalle || error.message);
        }

        const { estado, mensaje: textoError } = mensajeDeError(error);
        return res.status(estado).json({ success: false, mensaje: textoError });
    }
};

// GET /api/asistente/cuota
const cuota = async (req, res) => {
    const datos = await asistente.obtenerCuota();

    if (!datos) {
        return res.status(503).json({
            success: false,
            mensaje: 'No se pudo consultar la cuota del asistente en este momento.'
        });
    }

    return res.status(200).json({ success: true, data: datos });
};

module.exports = { chat, cuota, leerHistorial };