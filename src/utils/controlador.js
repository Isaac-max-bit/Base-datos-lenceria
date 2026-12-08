const { estadoDeError } = require('./respuestas');

// ============================================================
// AYUDANTES PARA CONTROLADORES DE SOLO LECTURA
// Los usan el dashboard y las herramientas de datos del asistente.
// ============================================================

// Lee un parámetro de query como entero dentro de un rango.
// Sin valor devuelve el predeterminado; con valor inválido devuelve null.
const leerEntero = (valor, predeterminado, minimo, maximo) => {
    if (valor === undefined || valor === '') return predeterminado;

    const numero = Number(valor);

    return Number.isInteger(numero) && numero >= minimo && numero <= maximo
        ? numero
        : null;
};

// Valida una fecha "YYYY-MM-DD" real. Vacía devuelve null; inválida devuelve undefined.
const leerFecha = (valor) => {
    if (valor === undefined || valor === '') return null;
    if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return undefined;

    const fecha = new Date(`${valor}T00:00:00Z`);
    return Number.isNaN(fecha.getTime()) || fecha.toISOString().slice(0, 10) !== valor
        ? undefined
        : valor;
};

// Lee ?desde=&hasta= como [desde, hasta], o { error } si no son válidos.
const leerRango = (req) => {
    const desde = leerFecha(req.query.desde);
    const hasta = leerFecha(req.query.hasta);

    if (desde === undefined) return { error: 'La fecha "desde" debe tener formato YYYY-MM-DD' };
    if (hasta === undefined) return { error: 'La fecha "hasta" debe tener formato YYYY-MM-DD' };
    if (desde && hasta && desde > hasta) {
        return { error: 'La fecha "desde" no puede ser posterior a "hasta"' };
    }

    return [desde, hasta];
};

// Crea un controlador: valida parámetros, llama al servicio y arma la respuesta.
//   leerParametros(req) -> arreglo de argumentos, o { error } si son inválidos.
const crearControlador = ({ servicio, mensaje, mensajeError, leerParametros }) =>
    async (req, res) => {
        try {
            const parametros = leerParametros ? leerParametros(req) : [];

            if (parametros.error) {
                return res.status(400).json({
                    success: false,
                    mensaje: parametros.error
                });
            }

            const resultado = await servicio(...parametros);

            if (resultado?.error) {
                return res.status(estadoDeError(resultado)).json({
                    success: false,
                    mensaje: resultado.error
                });
            }

            return res.status(200).json({
                success: true,
                mensaje,
                data: resultado
            });
        } catch (error) {
            console.error(`${mensajeError}:`, error);

            return res.status(500).json({
                success: false,
                mensaje: mensajeError
            });
        }
    };

// Atajo para endpoints con un solo parámetro entero.
const conEntero = (nombre, etiqueta, predeterminado, minimo, maximo) => (req) => {
    const valor = leerEntero(req.query[nombre], predeterminado, minimo, maximo);
    return valor === null
        ? { error: `${etiqueta} debe ser un entero entre ${minimo} y ${maximo}` }
        : [valor];
};

module.exports = { leerEntero, leerFecha, leerRango, crearControlador, conEntero };
