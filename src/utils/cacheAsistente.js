// ============================================================
// CACHÉ DEL ASISTENTE EN LA TABLA "Configuracion"
// Guarda búsquedas y informes por un tiempo limitado (7 días por defecto)
// para no gastar cupo de búsqueda ni de modelo en lo mismo dos veces.
// Si la base no responde, la caché se omite: nunca bloquea al asistente.
// ============================================================

const { obtenerSupabaseAdmin } = require('../../config/supabaseAdmin');

const TABLA = 'Configuracion';
const PREFIJO = 'asistente_cache_';
const DIAS_CACHE = 7;
const MS_DIA = 24 * 60 * 60 * 1000;

const leerCache = async (clave) => {
    const admin = obtenerSupabaseAdmin();
    if (!admin) return null;

    try {
        const { data, error } = await admin
        .from(TABLA)
        .select('valor')
        .eq('clave', PREFIJO + clave)
        .maybeSingle();

     if (error || !data?.valor) return null;

        const { expira, datos } = JSON.parse(data.valor);
        if (!expira || expira < Date.now()) return null;

        return datos;
    } catch (error) {
        console.warn('Caché del asistente no disponible (lectura):', error.message);
        return null;
    }
    };

const guardarCache = async (clave, datos, dias = DIAS_CACHE) => {
    const admin = obtenerSupabaseAdmin();
    if (!admin) return false;

    try {
        const { error } = await admin.from(TABLA).upsert(
            [
                {
                    clave: PREFIJO + clave,
                    valor: JSON.stringify({expira: Date.now() + dias * MS_DIA, datos}),
                    actualizado_en: new Date().toISOString()
                }
            ],
            { onConflict: 'clave' }
        );

        if (error) throw error;
        return true;
    } catch (error) {
        console.warn('Cache del asistente no disponible (escritura):', error.message);
        return false;
    }
};

module.exports = { leerCache, guardarCache, DIAS_CACHE };