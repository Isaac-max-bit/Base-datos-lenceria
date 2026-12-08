// ============================================================
// CONTROLADOR DEL DASHBOARD
// Solo administradores (la protección está en dashboard.route.js).
// ============================================================

const dashboardServicio = require('../services/dashboard.servicio');
const {
    leerEntero,
    leerRango,
    crearControlador,
    conEntero
} = require('../utils/controlador');

// GET /api/dashboard/resumen?umbral=5
const obtenerResumen = crearControlador({
    servicio: dashboardServicio.obtenerResumen,
    mensaje: 'Resumen del dashboard obtenido correctamente',
    mensajeError: 'No se pudo obtener el resumen del dashboard',
    leerParametros: conEntero('umbral', 'El umbral', 5, 0, 1000)
});

// GET /api/dashboard/ventas-totales?desde=2026-01-01&hasta=2026-12-31
const obtenerVentasTotales = crearControlador({
    servicio: dashboardServicio.obtenerVentasTotales,
    mensaje: 'Ventas totales obtenidas correctamente',
    mensajeError: 'No se pudieron obtener las ventas totales',
    leerParametros: leerRango
});

// GET /api/dashboard/pedidos-por-estado
const obtenerPedidosPorEstado = crearControlador({
    servicio: dashboardServicio.obtenerPedidosPorEstado,
    mensaje: 'Pedidos por estado obtenidos correctamente',
    mensajeError: 'No se pudieron obtener los pedidos por estado'
});

// GET /api/dashboard/pedidos-recientes?limite=10
const obtenerPedidosRecientes = crearControlador({
    servicio: dashboardServicio.obtenerPedidosRecientes,
    mensaje: 'Pedidos recientes obtenidos correctamente',
    mensajeError: 'No se pudieron obtener los pedidos recientes',
    leerParametros: conEntero('limite', 'El límite', 10, 1, 50)
});

// GET /api/dashboard/productos-bajo-stock?umbral=5&limite=20
const obtenerProductosBajoStock = crearControlador({
    servicio: dashboardServicio.obtenerProductosBajoStock,
    mensaje: 'Productos con stock bajo obtenidos correctamente',
    mensajeError: 'No se pudieron obtener los productos con stock bajo',
    leerParametros: (req) => {
        const umbral = leerEntero(req.query.umbral, 5, 0, 1000);
        const limite = leerEntero(req.query.limite, 20, 1, 100);

        if (umbral === null) return { error: 'El umbral debe ser un entero entre 0 y 1000' };
        if (limite === null) return { error: 'El límite debe ser un entero entre 1 y 100' };

        return [umbral, limite];
    }
});

// GET /api/dashboard/productos-mas-vendidos?limite=5&desde=2026-01-01&hasta=2026-12-31
const obtenerProductosMasVendidos = crearControlador({
    servicio: dashboardServicio.obtenerProductosMasVendidos,
    mensaje: 'Productos más vendidos obtenidos correctamente',
    mensajeError: 'No se pudieron obtener los productos más vendidos',
    leerParametros: (req) => {
        const limite = leerEntero(req.query.limite, 5, 1, 50);
        const rango = leerRango(req);

        if (limite === null) return { error: 'El límite debe ser un entero entre 1 y 50' };
        if (rango.error) return rango;

        return [limite, ...rango];
    }
});

// GET /api/dashboard/ventas-por-mes?meses=12
const obtenerVentasPorMes = crearControlador({
    servicio: dashboardServicio.obtenerVentasPorMes,
    mensaje: 'Ventas por mes obtenidas correctamente',
    mensajeError: 'No se pudieron obtener las ventas por mes',
    leerParametros: conEntero('meses', 'Los meses', 12, 1, 36)
});

// GET /api/dashboard/usuarios-nuevos?dias=30
const obtenerUsuariosNuevos = crearControlador({
    servicio: dashboardServicio.obtenerUsuariosNuevos,
    mensaje: 'Usuarios nuevos obtenidos correctamente',
    mensajeError: 'No se pudieron obtener los usuarios nuevos',
    leerParametros: conEntero('dias', 'Los días', 30, 1, 365)
});

// GET /api/dashboard/ventas-por-dia?dias=30
const obtenerVentasPorDia = crearControlador({
    servicio: dashboardServicio.obtenerVentasPorDia,
    mensaje: 'Ventas por día obtenidas correctamente',
    mensajeError: 'No se pudieron obtener las ventas por día',
    leerParametros: conEntero('dias', 'Los días', 30, 1, 365)
});

// GET /api/dashboard/pedidos-por-dia?dias=7
// Igual que ventas-por-dia pero sin ingresos (disponible para vendedores).
const obtenerPedidosPorDia = crearControlador({
    servicio: dashboardServicio.obtenerPedidosPorDia,
    mensaje: 'Pedidos por día obtenidos correctamente',
    mensajeError: 'No se pudieron obtener los pedidos por día',
    leerParametros: conEntero('dias', 'Los días', 7, 1, 365)
});

// GET /api/dashboard/ventas-por-categoria?desde=2026-01-01&hasta=2026-12-31
const obtenerVentasPorCategoria = crearControlador({
    servicio: dashboardServicio.obtenerVentasPorCategoria,
    mensaje: 'Ventas por categoría obtenidas correctamente',
    mensajeError: 'No se pudieron obtener las ventas por categoría',
    leerParametros: leerRango
});

// GET /api/dashboard/usuarios-por-rol
const obtenerUsuariosPorRol = crearControlador({
    servicio: dashboardServicio.obtenerUsuariosPorRol,
    mensaje: 'Usuarios por rol obtenidos correctamente',
    mensajeError: 'No se pudieron obtener los usuarios por rol'
});

module.exports = {
    obtenerResumen,
    obtenerVentasTotales,
    obtenerPedidosPorEstado,
    obtenerPedidosRecientes,
    obtenerProductosBajoStock,
    obtenerProductosMasVendidos,
    obtenerVentasPorMes,
    obtenerUsuariosNuevos,
    obtenerVentasPorDia,
    obtenerPedidosPorDia,
    obtenerVentasPorCategoria,
    obtenerUsuariosPorRol
};