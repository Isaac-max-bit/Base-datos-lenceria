const servicio = require('../services/pedidoAdmin.servicio');
const { obtenerIdValido, estadoDeError, errorInterno } = require('../utils/respuestas');

// GET /pedidos
const listar = async (req, res) => {
    try {
        const resultado = await servicio.listar();

        if (resultado.error) {
            return res.status(estadoDeError(resultado)).json({ error: resultado.error });
        }

        return res.status(200).json(resultado);
    } catch (error) {
        return errorInterno(res, 'Error al listar pedidos',
            'No se pudieron obtener los pedidos', error);
    }
};

// PATCH /pedidos/:id/estado  { estado }
const cambiarEstado = async (req, res) => {
    try {
        const id = obtenerIdValido(req.params.id);
        if (!id) return res.status(400).json({ error: 'ID no válido' });

        const resultado = await servicio.cambiarEstado(id, req.body?.estado);

        if (resultado.error) {
            const estado = resultado.tipo === 'no_encontrado' ? 404 : estadoDeError(resultado);
            return res.status(estado).json({ error: resultado.error });
        }

        return res.status(200).json(resultado);
    } catch (error) {
        return errorInterno(res, 'Error al cambiar el estado del pedido',
            'No se pudo actualizar el pedido', error);
    }
};

module.exports = { listar, cambiarEstado };
