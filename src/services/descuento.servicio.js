const { obtenerSupabaseAdmin } = require('../../config/supabaseAdmin');

// ============================================================
// DESCUENTOS (códigos promocionales)
// Tabla "Descuento" (ver sql/003_descuentos_configuracion.sql).
// ============================================================

const TABLA = 'Descuento';
const CAMPOS =
    'id_descuento, codigo, descripcion, tipo, valor, minimo_compra, usos_maximos, usos, fecha_inicio, fecha_fin, activo, creado_en';

const MENSAJES = {
    sinServiceRole: 'Falta SUPABASE_SERVICE_ROLE_KEY en el .env del backend.',
    noExiste: 'El descuento no existe',
    codigoRepetido: 'Ya existe un descuento con ese código',
    sinTabla:
        'Falta la tabla "Descuento". Ejecuta sql/003_descuentos_configuracion.sql en Supabase.'
};

const fallo = (mensaje, tipo = 'validacion') => ({ error: mensaje, tipo });

const texto = (valor) => (typeof valor === 'string' ? valor.trim() : '');

const numeroONulo = (valor) =>
    valor === null || valor === undefined || valor === '' ? null : Number(valor);

const fechaONula = (valor) => {
    if (valor === null || valor === undefined || valor === '') return null;
    const fecha = new Date(valor);
    return Number.isNaN(fecha.getTime()) ? undefined : fecha.toISOString();
};

// Valida y normaliza los datos. `parcial` permite PATCH con pocos campos.
const normalizar = (datos, parcial = false) => {
    const limpio = {};
    const tiene = (campo) => datos[campo] !== undefined;

    if (!parcial || tiene('codigo')) {
        const codigo = texto(datos.codigo).toUpperCase().replace(/\s+/g, '');
        if (!/^[A-Z0-9_-]{3,30}$/.test(codigo)) {
            return fallo('El código debe tener de 3 a 30 letras, números, guiones o guion bajo');
        }
        limpio.codigo = codigo;
    }

    if (tiene('descripcion')) {
        limpio.descripcion = texto(datos.descripcion).slice(0, 120) || null;
    }

    if (!parcial || tiene('tipo')) {
        if (!['porcentaje', 'monto'].includes(datos.tipo)) {
            return fallo('El tipo debe ser "porcentaje" o "monto"');
        }
        limpio.tipo = datos.tipo;
    }

    if (!parcial || tiene('valor')) {
        const valor = Number(datos.valor);
        if (!Number.isFinite(valor) || valor <= 0) {
            return fallo('El valor debe ser mayor que 0');
        }
        limpio.valor = valor;
    }

    if (tiene('minimo_compra')) {
        const minimo = numeroONulo(datos.minimo_compra) ?? 0;
        if (!Number.isFinite(minimo) || minimo < 0) {
            return fallo('La compra mínima no puede ser negativa');
        }
        limpio.minimo_compra = minimo;
    }

    if (tiene('usos_maximos')) {
        const usos = numeroONulo(datos.usos_maximos);
        if (usos !== null && (!Number.isInteger(usos) || usos <= 0)) {
            return fallo('Los usos máximos deben ser un entero mayor que 0');
        }
        limpio.usos_maximos = usos;
    }

    for (const campo of ['fecha_inicio', 'fecha_fin']) {
        if (tiene(campo)) {
            const fecha = fechaONula(datos[campo]);
            if (fecha === undefined) return fallo('Una de las fechas no es válida');
            limpio[campo] = fecha;
        }
    }

    if (tiene('activo')) limpio.activo = Boolean(datos.activo);

    const tipo = limpio.tipo ?? datos.tipo;
    const valor = limpio.valor ?? Number(datos.valor);
    if (tipo === 'porcentaje' && valor > 100) {
        return fallo('Un descuento en porcentaje no puede superar 100');
    }

    if (
        limpio.fecha_inicio &&
        limpio.fecha_fin &&
        new Date(limpio.fecha_fin) < new Date(limpio.fecha_inicio)
    ) {
        return fallo('La fecha final no puede ser anterior a la inicial');
    }

    return { datos: limpio };
};

const traducirError = (error) => {
    if (error?.code === '23505') return fallo(MENSAJES.codigoRepetido, 'conflicto');
    if (error?.code === '42P01' || error?.code === 'PGRST205') {
        return fallo(MENSAJES.sinTabla, 'servidor');
    }
    return null;
};

// Un descuento sirve si está activo, no ha agotado sus usos y está
// dentro de sus fechas de vigencia.
const estaVigente = (descuento, ahora = Date.now()) => {
    if (!descuento?.activo) return false;

    if (
        descuento.usos_maximos != null &&
        Number(descuento.usos) >= Number(descuento.usos_maximos)
    ) {
        return false;
    }

    if (
        descuento.fecha_inicio &&
        new Date(descuento.fecha_inicio).getTime() > ahora
    ) {
        return false;
    }

    if (
        descuento.fecha_fin &&
        new Date(descuento.fecha_fin).getTime() < ahora
    ) {
        return false;
    }

    return true;
};

// Redondea a pesos y nunca deja el total por debajo de cero.
const calcularMonto = (descuento, subtotal) => {
    const base = Number(subtotal) || 0;
    if (base <= 0) return 0;

    const valor = Number(descuento.valor) || 0;
    const bruto =
        descuento.tipo === 'porcentaje' ? (base * valor) / 100 : valor;

    return Math.max(0, Math.min(base, Math.round(bruto)));
};

const formatoPesos = (valor) =>
    `$${Math.round(Number(valor) || 0).toLocaleString('es-CO')}`;

const publico = (descuento) => ({
    codigo: descuento.codigo,
    descripcion: descuento.descripcion,
    tipo: descuento.tipo,
    valor: Number(descuento.valor),
    minimo_compra: Number(descuento.minimo_compra) || 0,
    fecha_fin: descuento.fecha_fin
});

// Lista los códigos que la tienda puede mostrar al cliente. No expone
// usos internos ni fechas de inicio, solo lo necesario para la vitrina.
const listarPublicos = async () => {
    const admin = obtenerSupabaseAdmin();
    if (!admin) return fallo(MENSAJES.sinServiceRole, 'servidor');

    const { data, error } = await admin
        .from(TABLA)
        .select(CAMPOS)
        .eq('activo', true)
        .order('creado_en', { ascending: false });

    if (error) return traducirError(error) || Promise.reject(error);

    const ahora = Date.now();
    return (data || [])
        .filter((descuento) => estaVigente(descuento, ahora))
        .map(publico);
};

// Valida un código contra el subtotal del carrito y calcula el monto.
// La usa el checkout con sesión; el precio final siempre se decide en
// el servidor.
const validar = async (codigo, subtotal) => {
    const admin = obtenerSupabaseAdmin();
    if (!admin) return fallo(MENSAJES.sinServiceRole, 'servidor');

    const limpio = texto(codigo).toUpperCase().replace(/\s+/g, '');
    if (!limpio) return fallo('Escribe un código de descuento');

    const { data, error } = await admin
        .from(TABLA)
        .select(CAMPOS)
        .eq('codigo', limpio)
        .maybeSingle();

    if (error) return traducirError(error) || Promise.reject(error);
    if (!data) return fallo('El código no existe', 'no_encontrado');
    if (!estaVigente(data)) {
        return fallo('El código ya no está vigente', 'conflicto');
    }

    const base = Number(subtotal) || 0;
    if (base <= 0) {
        return fallo('No hay productos para aplicar el descuento');
    }

    const minimo = Number(data.minimo_compra) || 0;
    if (base < minimo) {
        return fallo(
            `Este código aplica en compras desde ${formatoPesos(minimo)}`,
            'conflicto'
        );
    }

    const monto = calcularMonto(data, base);
    if (monto <= 0) {
        return fallo('El código no aplica a este pedido');
    }

    return {
        valido: true,
        id_descuento: data.id_descuento,
        codigo: data.codigo,
        descripcion: data.descripcion,
        tipo: data.tipo,
        valor: Number(data.valor),
        monto,
        subtotal: base,
        total: Math.max(0, base - monto)
    };
};

// Suma un uso al código. No lanza: un fallo aquí no debe tumbar un
// pedido que ya se registró correctamente.
const registrarUso = async (idDescuento) => {
    if (!idDescuento) return;

    const admin = obtenerSupabaseAdmin();
    if (!admin) return;

    try {
        const { data, error } = await admin
            .from(TABLA)
            .select('usos')
            .eq('id_descuento', idDescuento)
            .maybeSingle();

        if (error || !data) return;

        await admin
            .from(TABLA)
            .update({ usos: (Number(data.usos) || 0) + 1 })
            .eq('id_descuento', idDescuento);
    } catch (errorUso) {
        console.error('No se pudo registrar el uso del descuento:', errorUso.message);
    }
};

const listar = async () => {
    const admin = obtenerSupabaseAdmin();
    if (!admin) return fallo(MENSAJES.sinServiceRole, 'servidor');

    const { data, error } = await admin
        .from(TABLA)
        .select(CAMPOS)
        .order('creado_en', { ascending: false });

    if (error) return traducirError(error) || Promise.reject(error);
    return data || [];
};

const crear = async (datos) => {
    const admin = obtenerSupabaseAdmin();
    if (!admin) return fallo(MENSAJES.sinServiceRole, 'servidor');

    const validado = normalizar(datos);
    if (validado.error) return validado;

    const { data, error } = await admin
        .from(TABLA)
        .insert(validado.datos)
        .select(CAMPOS)
        .single();

    if (error) return traducirError(error) || Promise.reject(error);
    return data;
};

const actualizar = async (id, datos) => {
    const admin = obtenerSupabaseAdmin();
    if (!admin) return fallo(MENSAJES.sinServiceRole, 'servidor');

    const validado = normalizar(datos, true);
    if (validado.error) return validado;

    if (Object.keys(validado.datos).length === 0) {
        return fallo('No hay datos para actualizar');
    }

    const { data, error } = await admin
        .from(TABLA)
        .update(validado.datos)
        .eq('id_descuento', id)
        .select(CAMPOS)
        .maybeSingle();

    if (error) return traducirError(error) || Promise.reject(error);
    if (!data) return fallo(MENSAJES.noExiste, 'no_encontrado');
    return data;
};

const eliminar = async (id) => {
    const admin = obtenerSupabaseAdmin();
    if (!admin) return fallo(MENSAJES.sinServiceRole, 'servidor');

    const { data, error } = await admin
        .from(TABLA)
        .delete()
        .eq('id_descuento', id)
        .select('id_descuento')
        .maybeSingle();

    if (error) return traducirError(error) || Promise.reject(error);
    if (!data) return fallo(MENSAJES.noExiste, 'no_encontrado');
    return { mensaje: 'Descuento eliminado' };
};

module.exports = {
    estaVigente,
    listar,
    listarPublicos,
    validar,
    registrarUso,
    crear,
    actualizar,
    eliminar
};
