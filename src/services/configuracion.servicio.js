const { obtenerSupabaseAdmin } = require('../../config/supabaseAdmin');

// ============================================================
// CONFIGURACIÓN DE LA TIENDA
// Pares clave/valor en la tabla "Configuracion". Solo se aceptan
// las claves definidas aquí, cada una con su validación.
// ============================================================

const TABLA = 'Configuracion';

const MENSAJES = {
    sinServiceRole: 'Falta SUPABASE_SERVICE_ROLE_KEY en el .env del backend.',
    sinTabla:
        'Falta la tabla "Configuracion" en Supabase.'
};

const fallo = (mensaje, tipo = 'validacion') => ({ error: mensaje, tipo });

const texto = (max) => (valor) => String(valor ?? '').trim().slice(0, max);

const dinero = (valor) => {
    const numero = Number(valor);
    if (!Number.isFinite(numero) || numero < 0) return null;
    return String(Math.round(numero));
};

const entero = (valor) => {
    const numero = Number(valor);
    if (!Number.isInteger(numero) || numero < 0) return null;
    return String(numero);
};

// clave -> { defecto, limpiar(valor) => string | null (null = inválido) }
const CLAVES = {
    nombre_tienda: { defecto: 'Lujo Rosado', limpiar: texto(80) },
    email_contacto: {
        defecto: '',
        limpiar: (valor) => {
            const correo = String(valor ?? '').trim().toLowerCase();
            if (correo === '') return '';
            return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo) && correo.length <= 254
                ? correo
                : null;
        }
    },
    telefono: { defecto: '', limpiar: texto(20) },
    direccion: { defecto: '', limpiar: texto(160) },
    costo_envio: { defecto: '0', limpiar: dinero },
    envio_gratis_desde: { defecto: '0', limpiar: dinero },
    umbral_stock_bajo: { defecto: '5', limpiar: entero },
    aviso_tienda: { defecto: '', limpiar: texto(160) },
    // Guía corta de tono para el asistente de contenido (máx. 600 caracteres).
    tono_marca: { defecto: '', limpiar: texto(600) }
};

const defectos = () =>
    Object.fromEntries(Object.entries(CLAVES).map(([clave, { defecto }]) => [clave, defecto]));

const obtener = async () => {
    const admin = obtenerSupabaseAdmin();
    if (!admin) return fallo(MENSAJES.sinServiceRole, 'servidor');

    const { data, error } = await admin.from(TABLA).select('clave, valor');

    if (error) {
        if (error.code === '42P01' || error.code === 'PGRST205') {
            return fallo(MENSAJES.sinTabla, 'servidor');
        }
        throw error;
    }

    const config = defectos();
    for (const fila of data || []) {
        if (fila.clave in config) config[fila.clave] = fila.valor;
    }
    return config;
};

const guardar = async (datos) => {
    const admin = obtenerSupabaseAdmin();
    if (!admin) return fallo(MENSAJES.sinServiceRole, 'servidor');

    const filas = [];

    for (const [clave, valor] of Object.entries(datos)) {
        if (!(clave in CLAVES)) continue;

        const limpio = CLAVES[clave].limpiar(valor);
        if (limpio === null) return fallo(`El valor de "${clave}" no es válido`);

        filas.push({
            clave,
            valor: limpio,
            actualizado_en: new Date().toISOString()
        });
    }

    if (filas.length === 0) return fallo('No hay ajustes válidos para guardar');

    const { error } = await admin.from(TABLA).upsert(filas, { onConflict: 'clave' });

    if (error) {
        if (error.code === '42P01' || error.code === 'PGRST205') {
            return fallo(MENSAJES.sinTabla, 'servidor');
        }
        throw error;
    }

    return obtener();
};

module.exports = { obtener, guardar };
