const supabase = require('../../config/supabaseClient');
const { obtenerSupabaseAdmin } = require('../../config/supabaseAdmin');
const {
    leerTodo,
    obtenerIdCancelado,
    soloVentasValidas
} = require('../utils/consultas');

const TABLA = 'Producto';

// Límite del escaparate público de más vendidos.
const LIMITE_MAS_VENDIDOS = 12;
const LIMITE_MAS_VENDIDOS_MAX = 50;
// El ranking cambia con cada pedido, pero no hace falta recalcularlo en cada
// visita: 30 s es suficiente y hace que la página abra casi al instante.
const TTL_RANKING_MS = 30 * 1000;
let cacheRanking = { expira: 0, datos: null };

// Relaciones reales de la base:
//   Producto.tipo_id            -> TipoProducto (categoría)
//   VarianteProducto.producto_id -> Producto (talla, color, stock)
//   ImagenProducto.producto_id   -> Producto (una o varias imágenes)
const CAMPOS_PUBLICOS = `
    *,
    TipoProducto ( id_tipo, nombre ),
    VarianteProducto ( id_variante, talla, color, stock ),
    ImagenProducto ( id_imagen, url, orden, es_principal )
`;

// El costo vive en ProductoCosto y es información interna: solo se consulta
// cuando quien pide es admin o vendedor.
const CAMPOS_COSTO = `
    ProductoCosto ( costo, es_estimado )
`;

const SELECT_PRODUCTO = (incluirCosto) =>
    incluirCosto ? `${CAMPOS_PUBLICOS}, ${CAMPOS_COSTO}` : CAMPOS_PUBLICOS;

// Columnas que el administrador puede modificar directamente en Producto.
// La categoría se cambia con tipo_id. El color y las imágenes se gestionan
// en VarianteProducto e ImagenProducto. El costo se guarda en ProductoCosto.
const CAMPOS_PERMITIDOS = [
    'nombre',
    'descripcion',
    'precio',
    'precio_anterior',
    'stock',
    'tipo_id',
    'costo'
];

const TABLA_COSTOS = 'ProductoCosto';

const CODIGO_LLAVE_FORANEA = '23503';
const CODIGO_CHECK = '23514';
// Otros errores de datos inválidos que NO deben salir como 500:
// 23502 NOT NULL · 22003 número fuera de rango · 22001 texto demasiado largo
const CODIGOS_DATOS_INVALIDOS = [CODIGO_CHECK, '23502', '22003', '22001'];

const MENSAJES = {
    cuerpoInvalido: 'Debes enviar un objeto JSON con los datos del producto',
    sinCampos: 'Debes enviar al menos un campo para actualizar',
    nombreObligatorio: 'El nombre es obligatorio',
    precioObligatorio: 'El precio es obligatorio',
    stockObligatorio: 'El stock es obligatorio',
    tipoObligatorio: 'El tipo de producto es obligatorio',
    camposObligatorios: 'Nombre, precio, stock y tipo son obligatorios',
    nombreInvalido: 'El nombre no es válido',
    descripcionInvalida: 'La descripción no es válida',
    precioInvalido: 'El precio debe ser un número válido no negativo',
    precioAnteriorInvalido:
        'El precio anterior debe ser un número válido no negativo o null',
    costoInvalido: 'El costo debe ser un número válido no negativo o null',
    stockInvalido: 'El stock debe ser un entero no negativo',
    tipoInvalido: 'El tipo de producto debe ser un entero válido',
    tipoNoExiste: 'El tipo de producto no existe',
    datosRechazados: 'La base de datos rechazó los valores enviados',
    productoEnUso:
        'No se puede eliminar el producto porque tiene registros asociados',
    sinServiceRole:
        'Falta SUPABASE_SERVICE_ROLE_KEY en el .env del backend. Es necesaria para crear, editar o eliminar productos.'
};

const fallo = (mensaje, tipo = 'validacion') => ({ error: mensaje, tipo });

// Las lecturas usan la clave pública. Las escrituras necesitan la service
// role: RLS permite leer Producto, pero no actualizarlo ni borrarlo.
const clienteEscritura = () => {
    const admin = obtenerSupabaseAdmin();
    if (!admin) return fallo(MENSAJES.sinServiceRole, 'servidor');
    return { admin };
};

// Costo: null quita el registro, un número lo crea o actualiza.
const validarCosto = (valor) => {
    if (valor === null) return { costo: null };
    if (typeof valor !== 'number' || !Number.isFinite(valor) || valor < 0) {
        return { error: MENSAJES.costoInvalido };
    }
    return { costo: valor };
};

// Inserta o actualiza el costo en ProductoCosto. Un costo manual nunca se
// marca como estimado.
const guardarCosto = async (admin, productoId, costo) => {
    if (costo === null) {
        const { error } = await admin
            .from(TABLA_COSTOS)
            .delete()
            .eq('producto_id', productoId);
        if (error) throw error;
        return;
    }

    const { error } = await admin.from(TABLA_COSTOS).upsert(
        {
            producto_id: productoId,
            costo,
            es_estimado: false,
            actualizado_en: new Date().toISOString()
        },
        { onConflict: 'producto_id' }
    );

    if (error) throw error;
};

// Las lecturas públicas usan la clave publicable. Cuando se pide el costo
// se usa la service role (el caller ya fue validado como admin/vendedor).
const clienteLectura = (incluirCosto) =>
    incluirCosto ? obtenerSupabaseAdmin() || supabase : supabase;

const esObjeto = (valor) =>
    typeof valor === 'object' && valor !== null && !Array.isArray(valor);

// Escapa % _ \ para que el texto buscado no actúe como comodín en ILIKE.
const escaparLike = (texto) => texto.replace(/[\\%_]/g, '\\$&');

const validarYNormalizar = (datos, modo) => {
    const valores = {};

    if (modo !== 'parcial') {
        if (
            datos.nombre === undefined &&
            datos.precio === undefined &&
            datos.stock === undefined &&
            datos.tipo_id === undefined
        ) {
            return { error: MENSAJES.camposObligatorios };
        }
        if (datos.nombre === undefined) return { error: MENSAJES.nombreObligatorio };
        if (datos.precio === undefined) return { error: MENSAJES.precioObligatorio };
        if (datos.stock === undefined) return { error: MENSAJES.stockObligatorio };
        if (datos.tipo_id === undefined) return { error: MENSAJES.tipoObligatorio };
    }

    if (datos.nombre !== undefined) {
        if (typeof datos.nombre !== 'string' || !datos.nombre.trim()) {
            return {
                error: modo === 'parcial'
                    ? MENSAJES.nombreInvalido
                    : MENSAJES.nombreObligatorio
            };
        }
        valores.nombre = datos.nombre.trim();
    }

    if (datos.descripcion !== undefined) {
        if (datos.descripcion !== null && typeof datos.descripcion !== 'string') {
            return { error: MENSAJES.descripcionInvalida };
        }
        valores.descripcion =
            datos.descripcion === null ? null : datos.descripcion.trim() || null;
    }

    if (datos.precio !== undefined) {
        if (
            typeof datos.precio !== 'number' ||
            !Number.isFinite(datos.precio) ||
            datos.precio < 0
        ) {
            return { error: MENSAJES.precioInvalido };
        }
        valores.precio = datos.precio;
    }

    if (datos.precio_anterior !== undefined) {
        if (datos.precio_anterior === null) {
            valores.precio_anterior = null;
        } else if (
            typeof datos.precio_anterior !== 'number' ||
            !Number.isFinite(datos.precio_anterior) ||
            datos.precio_anterior < 0
        ) {
            return { error: MENSAJES.precioAnteriorInvalido };
        } else {
            valores.precio_anterior = datos.precio_anterior;
        }
    }

    if (datos.stock !== undefined) {
        if (!Number.isInteger(datos.stock) || datos.stock < 0) {
            return { error: MENSAJES.stockInvalido };
        }
        valores.stock = datos.stock;
    }

    if (datos.tipo_id !== undefined) {
        if (!Number.isInteger(datos.tipo_id) || datos.tipo_id <= 0) {
            return { error: MENSAJES.tipoInvalido };
        }
        valores.tipo_id = datos.tipo_id;
    }

    return { valores };
};

// Devuelve un error si el cliente envía campos que no se pueden modificar.
const validarCamposPermitidos = (datos) => {
    const noPermitidos = Object.keys(datos).filter(
        (c) => !CAMPOS_PERMITIDOS.includes(c)
    );
    return noPermitidos.length > 0
        ? fallo(`Campos no permitidos: ${noPermitidos.join(', ')}`)
        : null;
};

const traducirErrorBD = (error) => {
    if (error.code === CODIGO_LLAVE_FORANEA) return fallo(MENSAJES.tipoNoExiste);
    if (CODIGOS_DATOS_INVALIDOS.includes(error.code)) {
        return fallo(MENSAJES.datosRechazados);
    }
    return null;
};

// Convierte la fila anidada de Supabase en un producto plano para el front:
// categoría desde TipoProducto, colores/tallas desde VarianteProducto,
// imagen principal y galería desde ImagenProducto.
const normalizarProducto = (fila, incluirCosto = false) => {
    if (!fila) return fila;

    const variantes = Array.isArray(fila.VarianteProducto)
        ? fila.VarianteProducto
        : [];

    const imagenes = Array.isArray(fila.ImagenProducto)
        ? [...fila.ImagenProducto].sort((a, b) => {
            if (Boolean(a.es_principal) !== Boolean(b.es_principal)) {
                return a.es_principal ? -1 : 1;
            }
            return (a.orden ?? 0) - (b.orden ?? 0);
        })
        : [];

    const colores = [...new Set(variantes.map((v) => v.color).filter(Boolean))];
    const tallas = [...new Set(variantes.map((v) => v.talla).filter(Boolean))];
    const stockVariantes = variantes.reduce(
        (total, v) => total + (Number(v.stock) || 0),
        0
    );

    const {
        TipoProducto,
        VarianteProducto,
        ImagenProducto,
        ProductoCosto,
        ...producto
    } = fila;

    const normalizado = {
        ...producto,
        categoria: TipoProducto?.nombre ?? null,
        tipo: TipoProducto?.nombre ?? null,
        color: colores[0] ?? null,
        colores,
        tallas,
        variantes,
        imagenes,
        imagen: imagenes[0]?.url ?? null,
        stock: variantes.length > 0 ? stockVariantes : (Number(producto.stock) || 0)
    };

    if (incluirCosto) {
        // PostgREST devuelve un objeto si la relación es uno a uno y un array
        // si es uno a muchos; se aceptan ambos casos.
        const registro = Array.isArray(ProductoCosto)
            ? ProductoCosto[0]
            : ProductoCosto;

        normalizado.costo = registro ? Number(registro.costo) : null;
        normalizado.costo_es_estimado = registro
            ? Boolean(registro.es_estimado)
            : false;
    }

    return normalizado;
};

// ---------------- CONSULTAS ----------------

const obtenerTodos = async ({ incluirCosto = false } = {}) => {
    const cliente = clienteLectura(incluirCosto);

    const { data, error } = await cliente
        .from(TABLA)
        .select(SELECT_PRODUCTO(incluirCosto))
        .order('id_producto', { ascending: true });

    if (error) throw error;
    return (data || []).map((fila) => normalizarProducto(fila, incluirCosto));
};

const buscarPorId = async (id, { incluirCosto = false } = {}) => {
    const cliente = clienteLectura(incluirCosto);

    const { data, error } = await cliente
        .from(TABLA)
        .select(SELECT_PRODUCTO(incluirCosto))
        .eq('id_producto', Number(id))
        .maybeSingle();

    if (error) throw error;
    return normalizarProducto(data, incluirCosto);
};

// Búsqueda por texto en el nombre. Se usa desde /productos/buscar?q=...
const buscarPorTexto = async (termino, { incluirCosto = false } = {}) => {
    const cliente = clienteLectura(incluirCosto);

    const { data, error } = await cliente
        .from(TABLA)
        .select(SELECT_PRODUCTO(incluirCosto))
        .ilike('nombre', `%${escaparLike(termino)}%`)
        .order('id_producto', { ascending: true });

    if (error) throw error;
    return (data || []).map((fila) => normalizarProducto(fila, incluirCosto));
};

// Ranking por producto. Se leen solo las columnas necesarias de DetallePedido
// (cantidad y producto_id de la variante) en lugar de traer el producto
// completo por cada línea vendida. El resultado se guarda 30 s en memoria.
const calcularRanking = async () => {
    if (cacheRanking.datos && Date.now() < cacheRanking.expira) {
        return cacheRanking.datos;
    }

    const admin = obtenerSupabaseAdmin();
    if (!admin) return [];

    const idCancelado = await obtenerIdCancelado(admin);

    const detalles = await leerTodo(() =>
        soloVentasValidas(
            admin
                .from('DetallePedido')
                .select(
                    'cantidad, VarianteProducto!inner ( producto_id ), Pedido!inner ( id_estado )'
                ),
            idCancelado,
            'Pedido.'
        ).order('id_detalle', { ascending: true })
    );

    const unidadesPorProducto = new Map();

    for (const detalle of detalles) {
        const variante = Array.isArray(detalle.VarianteProducto)
            ? detalle.VarianteProducto[0]
            : detalle.VarianteProducto;

        const idProducto = Number(variante?.producto_id);
        if (!Number.isInteger(idProducto)) continue;

        unidadesPorProducto.set(
            idProducto,
            (unidadesPorProducto.get(idProducto) || 0) +
                (Number(detalle.cantidad) || 0)
        );
    }

    const ranking = [...unidadesPorProducto.entries()]
        .map(([id_producto, unidadesVendidas]) => ({
            id_producto,
            unidadesVendidas
        }))
        .sort(
            (a, b) =>
                b.unidadesVendidas - a.unidadesVendidas ||
                a.id_producto - b.id_producto
        )
        .slice(0, LIMITE_MAS_VENDIDOS_MAX);

    cacheRanking = { expira: Date.now() + TTL_RANKING_MS, datos: ranking };
    return ranking;
};

// Escaparate público: productos ordenados por unidades vendidas.
// Si todavía no hay ventas (o falta la service role), devuelve las
// novedades para que la página de más vendidos nunca quede vacía.
const obtenerMasVendidos = async (
    limite = LIMITE_MAS_VENDIDOS,
    { incluirCosto = false } = {}
) => {
    const cantidad = Number.isInteger(limite)
        ? Math.min(Math.max(limite, 1), LIMITE_MAS_VENDIDOS_MAX)
        : LIMITE_MAS_VENDIDOS;

    const cliente = clienteLectura(incluirCosto);

    // Catálogo y ranking se piden en paralelo: la página tarda lo que tarde
    // la consulta más lenta, no la suma de las dos.
    const [resultadoRanking, resultadoProductos] = await Promise.allSettled([
        calcularRanking(),
        cliente
            .from(TABLA)
            .select(SELECT_PRODUCTO(incluirCosto))
            .order('id_producto', { ascending: false })
    ]);

    if (resultadoProductos.status === 'rejected') {
        throw resultadoProductos.reason;
    }

    const { data, error } = resultadoProductos.value;
    if (error) throw error;

    if (resultadoRanking.status === 'rejected') {
        console.error(
            'No se pudo calcular el ranking de más vendidos:',
            resultadoRanking.reason?.message
        );
    }

    const ranking = Array.isArray(resultadoRanking.value)
        ? resultadoRanking.value
        : [];

    const productos = (data || []).map((fila) =>
        normalizarProducto(fila, incluirCosto)
    );

    // Sin ventas todavía: se muestran las novedades.
    if (ranking.length === 0) return productos.slice(0, cantidad);

    const porId = new Map(
        productos.map((producto) => [Number(producto.id_producto), producto])
    );

    return ranking
        .map((fila) => {
            const producto = porId.get(Number(fila.id_producto));
            if (!producto) return null;

            return {
                ...producto,
                unidades_vendidas: Number(fila.unidadesVendidas) || 0
            };
        })
        .filter(Boolean)
        .slice(0, cantidad);
};

// ---------------- ESCRITURA ----------------

const crear = async (datos) => {
    if (!esObjeto(datos)) return fallo(MENSAJES.cuerpoInvalido);

    const noPermitidos = validarCamposPermitidos(datos);
    if (noPermitidos) return noPermitidos;

    const validacion = validarYNormalizar(datos, 'crear');
    if (validacion.error) return fallo(validacion.error);

    const validacionCosto =
        datos.costo === undefined ? null : validarCosto(datos.costo);
    if (validacionCosto?.error) return fallo(validacionCosto.error);

    const cliente = clienteEscritura();
    if (cliente.error) return cliente;

    const { data, error } = await cliente.admin
        .from(TABLA)
        .insert(validacion.valores)
        .select('id_producto')
        .single();

    if (error) {
        const conocido = traducirErrorBD(error);
        if (conocido) return conocido;
        throw error;
    }

    if (validacionCosto) {
        await guardarCosto(cliente.admin, data.id_producto, validacionCosto.costo);
    }

    const producto = await buscarPorId(data.id_producto, { incluirCosto: true });
    return { producto };
};

const actualizar = async (id, datos, parcial = false) => {
    if (!esObjeto(datos)) return fallo(MENSAJES.cuerpoInvalido);

    const campos = Object.keys(datos);
    if (campos.length === 0) return fallo(MENSAJES.sinCampos);

    const noPermitidos = validarCamposPermitidos(datos);
    if (noPermitidos) return noPermitidos;

    const validacion = validarYNormalizar(datos, parcial ? 'parcial' : 'completo');
    if (validacion.error) return fallo(validacion.error);

    const validacionCosto =
        datos.costo === undefined ? null : validarCosto(datos.costo);
    if (validacionCosto?.error) return fallo(validacionCosto.error);

    // PUT = reemplazo completo: la descripción es opcional, pero si no llega se limpia.
    if (!parcial && validacion.valores.descripcion === undefined) {
        validacion.valores.descripcion = null;
    }

    const cliente = clienteEscritura();
    if (cliente.error) return cliente;

    const hayCamposProducto = Object.keys(validacion.valores).length > 0;

    if (hayCamposProducto) {
        const { data, error } = await cliente.admin
            .from(TABLA)
            .update(validacion.valores)
            .eq('id_producto', Number(id))
            .select('id_producto')
            .maybeSingle();

        if (error) {
            const conocido = traducirErrorBD(error);
            if (conocido) return conocido;
            throw error;
        }

        if (!data) return null;
    } else {
        // Solo se envía el costo: confirmar que el producto exista.
        const { data, error } = await cliente.admin
            .from(TABLA)
            .select('id_producto')
            .eq('id_producto', Number(id))
            .maybeSingle();

        if (error) throw error;
        if (!data) return null;
    }

    if (validacionCosto) {
        await guardarCosto(cliente.admin, Number(id), validacionCosto.costo);
    }

    const producto = await buscarPorId(id, { incluirCosto: true });
    return producto ? { producto } : null;
};

const eliminar = async (id) => {
    const cliente = clienteEscritura();
    if (cliente.error) return cliente;

    const { data, error } = await cliente.admin
        .from(TABLA)
        .delete()
        .eq('id_producto', Number(id))
        .select('id_producto');

    if (error) {
        if (error.code === CODIGO_LLAVE_FORANEA) {
            return fallo(MENSAJES.productoEnUso, 'conflicto');
        }
        throw error;
    }

    if (!data || data.length === 0) return null;
    return { eliminado: true };
};

module.exports = {
    obtenerTodos,
    buscarPorId,
    buscarPorTexto,
    obtenerMasVendidos,
    crear,
    actualizar,
    eliminar
};
