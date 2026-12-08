const express = require('express');
const router = express.Router();

const control = require('../controller/asistenteDatos.control');
const { autenticar, requiereRol } = require('../middlewares/auth');

// Montado en app.js como /api/asistente

// GET /api/asistente - Verificar que el módulo esté activo (público).
router.get('/', (req, res) => {
    res.status(200).json({
        success: true,
        mensaje: 'Módulo del asistente activo'
    });
});

// Todo lo que sigue es solo para administradores.
router.use(autenticar, requiereRol('admin'));

// Herramientas de datos: lo único que el asistente puede consultar.
router.get('/herramientas/resumen-catalogo', control.resumenCatalogo);
router.get('/herramientas/ventas-resumen', control.ventasResumen);
router.get('/herramientas/inventario-estancados', control.inventarioEstancados);
router.get('/herramientas/inventario-reposicion', control.inventarioReposicion);
router.get('/herramientas/margen-por-producto', control.margenPorProducto);
router.get('/herramientas/descuentos-activos', control.descuentosActivos);

module.exports = router;
