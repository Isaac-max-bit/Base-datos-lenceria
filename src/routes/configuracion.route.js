const express = require('express');
const router = express.Router();

const configuracionControlador = require('../controller/configuracion.control');
const { validarBody } = require('../middlewares/validar');
const { autenticar, requiereRol } = require('../middlewares/auth');

// Montado en app.js como /configuracion. Solo administradores.
router.use(autenticar, requiereRol('admin'));

router.get('/', configuracionControlador.obtener);
router.patch('/', validarBody, configuracionControlador.guardar);

module.exports = router;
