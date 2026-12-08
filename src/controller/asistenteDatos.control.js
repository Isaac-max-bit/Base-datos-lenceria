// ============================================================
// CONTROLADOR DE LAS HERRAMIENTAS DE DATOS DEL ASISTENTE
// Solo administradores (la protección está en asistente.route.js).
// Sirven para probar cada herramienta en Postman y para ver exactamente
// lo que recibe el modelo.
// ============================================================

const servicio = require('../services/asistenteDatos.servicio');
const {
    leerEntero,
    leerRango,
    crearControlador,
    conEntero
} = require('../utils/controlador');

// GET /api/asistente/herramientas/resumen-catalogo
const resumenCatalogo = crearControlador({
    servicio: servicio.resumenCatalogo,
    mensaje: 'Resumen del catálogo obtenido correctamente',
    mensajeError: 'No se pudo obtener el resumen del catálogo'
});

// GET /api/asistente/herramientas/ventas-resumen?desde=2026-11-01&hasta=2026-11-30
const ventasResumen = crearControlador({
    servicio: servicio.ventasResumen,
    mensaje: 'Resumen de ventas obtenido correctamente',
    mensajeError: 'No se pudo obtener el resumen de ventas',
    leerParametros: leerRango
});

// GET /api/asistente/herramientas/inventario-estancados?dias=30
const inventarioEstancados = crearControlador({
    servicio: servicio.inventarioEstancados,
    mensaje: 'Inventario estancado obtenido correctamente',
    mensajeError: 'No se pudo obtener el inventario estancado',
    leerParametros: conEntero('dias', 'Los días', 30, 7, 365)
});

// GET /api/asistente/herramientas/inventario-reposicion?dias=30&objetivo=30
const inventarioReposicion = crearControlador({
    servicio: servicio.inventarioReposicion,
    mensaje: 'Reposición sugerida obtenida correctamente',
    mensajeError: 'No se pudo obtener la reposición sugerida',
    leerParametros: (req) => {
        const dias = leerEntero(req.query.dias, 30, 7, 365);
        const objetivo = leerEntero(req.query.objetivo, 30, 7, 180);

        if (dias === null) return { error: 'Los días deben ser un entero entre 7 y 365' };
        if (objetivo === null) return { error: 'El objetivo debe ser un entero entre 7 y 180' };

        return [dias, objetivo];
    }
});

// GET /api/asistente/herramientas/margen-por-producto?descuento=20&limite=20
const margenPorProducto = crearControlador({
    servicio: servicio.margenPorProducto,
    mensaje: 'Márgenes por producto obtenidos correctamente',
    mensajeError: 'No se pudieron obtener los márgenes por producto',
    leerParametros: (req) => {
        const descuento = leerEntero(req.query.descuento, 0, 0, 90);
        const limite = leerEntero(req.query.limite, 20, 1, 50);

        if (descuento === null) return { error: 'El descuento debe ser un entero entre 0 y 90' };
        if (limite === null) return { error: 'El límite debe ser un entero entre 1 y 50' };

        return [descuento, limite];
    }
});

// GET /api/asistente/herramientas/descuentos-activos
const descuentosActivos = crearControlador({
    servicio: servicio.descuentosActivos,
    mensaje: 'Descuentos activos obtenidos correctamente',
    mensajeError: 'No se pudieron obtener los descuentos activos'
});

module.exports = {
    resumenCatalogo,
    ventasResumen,
    inventarioEstancados,
    inventarioReposicion,
    margenPorProducto,
    descuentosActivos
};
