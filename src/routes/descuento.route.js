const express = require('express');
const router = express.Router();

const descuentoControlador = require('../controller/descuento.control');
const { validarId, validarBody } = require('../middlewares/validar');
const { autenticar, requiereRol } = require('../middlewares/auth');

// Montado en app.js como /descuentos.

// Rutas públicas para la tienda: mostrar códigos y validarlos antes
// de pagar. No exponen datos internos ni permiten modificarlos.
router.get('/publicos', descuentoControlador.listarPublicos);
router.post('/validar', validarBody, descuentoControlador.validar);

// El resto es solo para administradores.
router.use(autenticar, requiereRol('admin'));

router.get('/', descuentoControlador.listar);
router.post('/', validarBody, descuentoControlador.crear);
router.patch('/:id', validarId, validarBody, descuentoControlador.actualizar);
router.delete('/:id', validarId, descuentoControlador.eliminar);

module.exports = router;
