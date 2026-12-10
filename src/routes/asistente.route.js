const express = require('express');
const router = express.Router();

const control = require('../controller/asistenteDatos.control');
const asistenteControl = require('../controller/asistente.control');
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

// Chat del asistente y cuota diaria del proveedor.
router.post('/chat', asistenteControl.chat);
router.post('/chat/stream', asistenteControl.chatStream);
router.get('/cuota', asistenteControl.cuota);

// Competidores: aprobar, descartar y consultar los guardados.
router.get('/competidores', asistenteControl.listarCompetidores);
router.post('/competidores', asistenteControl.responderCompetidor);

// Herramientas de datos (para probar cada una en Postman y ver lo que recibe el modelo).
router.get('/herramientas/resumen-catalogo', control.resumenCatalogo);
router.get('/herramientas/ventas-resumen', control.ventasResumen);
router.get('/herramientas/inventario-estancados', control.inventarioEstancados);
router.get('/herramientas/inventario-reposicion', control.inventarioReposicion);
router.get('/herramientas/margen-por-producto', control.margenPorProducto);
router.get('/herramientas/descuentos-activos', control.descuentosActivos);

module.exports = router;