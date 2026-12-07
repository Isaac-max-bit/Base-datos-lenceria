const express = require('express');
const router = express.Router();

const pedidoControlador = require('../controller/pedido.control');
const pedidoAdminControlador = require('../controller/pedidoAdmin.control');
const { validarId, validarBody } = require('../middlewares/validar');
const { autenticar, requiereRol } = require('../middlewares/auth');

// Montado en app.js como /pedidos

// GET /pedidos/:id/seguimiento - Estado y tiempos del pedido (sin sesión).
// Solo expone el estado y la línea de tiempo, no datos del cliente.
router.get('/:id/seguimiento', validarId, pedidoControlador.seguimiento);

// ---- Panel administrativo (admin y vendedor) ----

// GET /pedidos - Todos los pedidos con cliente y productos.
router.get(
    '/',
    autenticar,
    requiereRol('admin', 'vendedor'),
    pedidoAdminControlador.listar
);

// PATCH /pedidos/:id/estado - Cambiar el estado de un pedido.
router.patch(
    '/:id/estado',
    autenticar,
    requiereRol('admin', 'vendedor'),
    validarId,
    validarBody,
    pedidoAdminControlador.cambiarEstado
);

module.exports = router;
