const servicio = require('../services/configuracion.servicio');
const { estadoDeError, errorInterno } = require('../utils/respuestas');

const responder = (res, resultado) =>
    resultado.error
        ? res.status(estadoDeError(resultado)).json({ error: resultado.error })
        : res.status(200).json(resultado);

// GET /configuracion
const obtener = async (req, res) => {
    try {
        return responder(res, await servicio.obtener());
    } catch (error) {
        return errorInterno(res, 'Error al leer la configuración',
            'No se pudo obtener la configuración', error);
    }
};

// PATCH /configuracion
const guardar = async (req, res) => {
    try {
        return responder(res, await servicio.guardar(req.body || {}));
    } catch (error) {
        return errorInterno(res, 'Error al guardar la configuración',
            'No se pudo guardar la configuración', error);
    }
};

module.exports = { obtener, guardar };
