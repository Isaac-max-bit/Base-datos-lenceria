// ============================================================
// CONTROLADOR DEL CHAT DEL ASISTENTE
// Protegido por autenticar + requiereRol('admin') en asistente.route.js.
// ============================================================

const asistente = require('../services/asistente.servicio');
const competidoresServicio = require('../services/competidores.servicio');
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

// Valida modo, mensaje e historial. Se comparte entre el chat normal y el stream.
const prepararChat = (cuerpo) => {
    const modo = cuerpo.modo;
    if (!MODOS.includes(modo)) {
        return {
            estado: 400,
            error: 'El modo debe ser uno de: ' + MODOS.join(', ')
        };
    }

    const mensaje = typeof cuerpo.mensaje === 'string' ? cuerpo.mensaje.trim() : '';
    if (!mensaje || mensaje.length > MAX_CARACTERES_MENSAJE) {
        return {
            estado: 400,
            error: `El mensaje debe tener entre 1 y ${MAX_CARACTERES_MENSAJE} caracteres`
        };
    }

    const leido = leerHistorial(cuerpo.historial);
    if (leido.error) return { estado: 400, error: leido.error };

    return { modo, mensaje, historial: leido.historial };
};

// POST /api/asistente/chat   { mensaje, modo, historial? }
const chat = async (req, res) => {
    const preparado = prepararChat(req.body || {});
    if (preparado.error) {
        return res.status(preparado.estado).json({ success: false, mensaje: preparado.error });
    }

    const { mensaje, modo, historial } = preparado;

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
            historial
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

// POST /api/asistente/chat/stream
// Mismo chat, pero envía el texto por SSE mientras el modelo lo escribe.
const chatStream = async (req, res) => {
    const preparado = prepararChat(req.body || {});
    if (preparado.error) {
        return res.status(preparado.estado).json({ success: false, mensaje: preparado.error });
    }

    const { mensaje, modo, historial } = preparado;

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

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let abierto = true;
    res.on('close', () => {
        abierto = false;
    });

    const enviar = (evento, datos) => {
        if (!abierto || res.writableEnded) return;
        res.write(`event: ${evento}\ndata: ${JSON.stringify(datos)}\n\n`);
    };

    // La cuota se consulta en paralelo para no retrasar el cierre.
    const cuotaPromesa = asistente.obtenerCuota();

    try {
        const resultado = await asistente.ejecutarAsistente(
            { mensaje, modo, historial },
            {
                onDelta: (texto) => enviar('delta', { texto }),
                onReset: () => enviar('reiniciar', {}),
                onEstado: (estado) => enviar('estado', estado)
            }
        );

        const cuota = await cuotaPromesa;
        enviar('fin', { ...resultado, cuota });
    } catch (error) {
        if (!(error instanceof asistente.ErrorAsistente)) {
            console.error('Error inesperado en el asistente (stream):', error);
        } else {
            console.error(`Asistente stream (${error.tipo}):`, error.detalle || error.message);
        }

        const { mensaje: textoError } = mensajeDeError(error);
        enviar('error', {
            tipo: error?.tipo ?? 'general',
            mensaje: textoError
        });
    } finally {
        if (!res.writableEnded) res.end();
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

// GET /api/asistente/competidores
const listarCompetidores = async (req, res) => {
    try {
        const competidores = await competidoresServicio.listar();
        return res.status(200).json({ success: true, data: { competidores } });
    } catch (error) {
        console.error('Error al listar competidores:', error);
        return res.status(500).json({
            success: false,
            mensaje: 'No se pudieron obtener los competidores guardados.'
        });
    }
};

// POST /api/asistente/competidores   { accion, competidor: { nombre, url } }
const responderCompetidor = async (req, res) => {
    const cuerpo = req.body || {};
    const accion = cuerpo.accion;
    const competidor = cuerpo.competidor;

    if (accion !== 'aprobar' && accion !== 'descartar') {
        return res.status(400).json({
            success: false,
            mensaje: 'La acción debe ser "aprobar" o "descartar".'
        });
    }

    if (!competidor || !competidoresServicio.esUrlSegura(String(competidor.url ?? '').trim())) {
        return res.status(400).json({
            success: false,
            mensaje: 'El competidor debe tener un enlace http(s) válido.'
        });
    }

    try {
        const lista =
            accion === 'aprobar'
                ? await competidoresServicio.aprobar(competidor)
                : await competidoresServicio.descartar(competidor);

        if (!lista) {
            return res.status(400).json({
                success: false,
                mensaje: 'El competidor debe tener un enlace http(s) válido.'
            });
        }

        return res.status(200).json({ success: true, data: { competidores: lista } });
    } catch (error) {
        console.error('Error al guardar competidor:', error);
        return res.status(500).json({
            success: false,
            mensaje: 'No se pudo guardar el competidor.'
        });
    }
};

module.exports = {
    chat,
    chatStream,
    cuota,
    listarCompetidores,
    responderCompetidor,
    leerHistorial
};