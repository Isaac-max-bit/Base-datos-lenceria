// ============================================================
// CONTROLADOR DE PEDIDOS
// Los pedidos solo se crean con sesión mediante POST /carrito/confirmar.
// GET /pedidos/:id/seguimiento es público y solo expone el estado y
// los tiempos del pedido, nunca datos del cliente.
// ============================================================

const seguimientoServicio = require('../services/pedidoSeguimiento.servicio');
const {
    obtenerIdValido,
    estadoDeError,
    errorInterno
} = require('../utils/respuestas');

// GET /pedidos/:id/seguimiento
const seguimiento = async (req, res) => {
    try {
        const id = obtenerIdValido(req.params.id);
        if (!id) return res.status(400).json({ error: 'ID no válido' });

        const resultado = await seguimientoServicio.obtener(id);

        if (resultado.error) {
            const estado =
                resultado.tipo === 'no_encontrado'
                    ? 404
                    : estadoDeError(resultado);

            return res.status(estado).json({ error: resultado.error });
        }

        return res.status(200).json(resultado);
    } catch (error) {
        return errorInterno(
            res,
            'Error al obtener el seguimiento del pedido',
            'No se pudo obtener el seguimiento',
            error
        );
    }
};

module.exports = { seguimiento };
