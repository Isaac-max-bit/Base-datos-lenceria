const servicio = require('../services/descuento.servicio');
const { obtenerIdValido, estadoDeError, errorInterno } = require('../utils/respuestas');

const estadoHttp = (resultado) =>
    resultado.tipo === 'no_encontrado' ? 404 : estadoDeError(resultado);

const responder = (res, resultado, codigoOk = 200) =>
    resultado.error
        ? res.status(estadoHttp(resultado)).json({ error: resultado.error })
        : res.status(codigoOk).json(resultado);

const listar = async (req, res) => {
    try {
        return responder(res, await servicio.listar());
    } catch (error) {
        return errorInterno(res, 'Error al listar descuentos',
            'No se pudieron obtener los descuentos', error);
    }
};

// GET /descuentos/publicos (sin sesión)
const listarPublicos = async (req, res) => {
    try {
        return responder(res, await servicio.listarPublicos());
    } catch (error) {
        return errorInterno(res, 'Error al listar descuentos públicos',
            'No se pudieron obtener los descuentos', error);
    }
};

// POST /descuentos/validar (sin sesión)  { codigo, subtotal }
const validar = async (req, res) => {
    try {
        const { codigo, subtotal } = req.body || {};
        return responder(res, await servicio.validar(codigo, subtotal));
    } catch (error) {
        return errorInterno(res, 'Error al validar el descuento',
            'No se pudo validar el descuento', error);
    }
};

const crear = async (req, res) => {
    try {
        return responder(res, await servicio.crear(req.body || {}), 201);
    } catch (error) {
        return errorInterno(res, 'Error al crear el descuento',
            'No se pudo crear el descuento', error);
    }
};

const actualizar = async (req, res) => {
    try {
        const id = obtenerIdValido(req.params.id);
        if (!id) return res.status(400).json({ error: 'ID no válido' });
        return responder(res, await servicio.actualizar(id, req.body || {}));
    } catch (error) {
        return errorInterno(res, 'Error al actualizar el descuento',
            'No se pudo actualizar el descuento', error);
    }
};

const eliminar = async (req, res) => {
    try {
        const id = obtenerIdValido(req.params.id);
        if (!id) return res.status(400).json({ error: 'ID no válido' });
        return responder(res, await servicio.eliminar(id));
    } catch (error) {
        return errorInterno(res, 'Error al eliminar el descuento',
            'No se pudo eliminar el descuento', error);
    }
};

module.exports = {
    listar,
    listarPublicos,
    validar,
    crear,
    actualizar,
    eliminar
};
