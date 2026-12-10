// ============================================================
// COMPETIDORES APROBADOS POR EL ADMINISTRADOR
// Se guardan en la tabla "Configuracion" con la clave "competidores".
// Solo se aceptan enlaces http(s); el nombre es opcional y, si falta,
// se usa el dominio del enlace.
// ============================================================

const { obtenerSupabaseAdmin } = require('../../config/supabaseAdmin');

const TABLA = 'Configuracion';
const CLAVE = 'competidores';
const MAX_COMPETIDORES = 20;

const esUrlSegura = (url) => /^https?:\/\/\S+$/i.test(url);

const nombreDe = (nombre, url) => {
    const limpio = String(nombre ?? '').trim().slice(0, 160);
    if (limpio) return limpio;

    try {
        return new URL(url).hostname.replace(/^www\./, '');
    } catch {
        return url;
    }
};

// Devuelve { nombre, url } o null si el enlace no es válido.
const normalizarCompetidor = (competidor) => {
    const url = String(competidor?.url ?? '').trim().slice(0, 500);
    if (!esUrlSegura(url)) return null;

    return { nombre: nombreDe(competidor?.nombre, url), url };
};

const parsearLista = (valor) => {
    try {
        const lista = JSON.parse(String(valor ?? '[]'));
        if (!Array.isArray(lista)) return [];

        return lista
            .map(normalizarCompetidor)
            .filter(Boolean)
            .slice(0, MAX_COMPETIDORES);
    } catch {
        return [];
    }
};

const listar = async () => {
    const admin = obtenerSupabaseAdmin();
    if (!admin) return [];

    const { data, error } = await admin
        .from(TABLA)
        .select('valor')
        .eq('clave', CLAVE)
        .maybeSingle();

    if (error) throw error;
    return parsearLista(data?.valor);
};

const guardar = async (lista) => {
    const admin = obtenerSupabaseAdmin();
    if (!admin) {
        throw new Error('Falta SUPABASE_SERVICE_ROLE_KEY en el .env del backend');
    }

    const limpia = (Array.isArray(lista) ? lista : [])
        .map(normalizarCompetidor)
        .filter(Boolean)
        .slice(0, MAX_COMPETIDORES);

    const { error } = await admin.from(TABLA).upsert(
        [
            {
                clave: CLAVE,
                valor: JSON.stringify(limpia),
                actualizado_en: new Date().toISOString()
            }
        ],
        { onConflict: 'clave' }
    );

    if (error) throw error;
    return limpia;
};

const aprobar = async (competidor) => {
    const nuevo = normalizarCompetidor(competidor);
    if (!nuevo) return null;

    const lista = await listar();
    const sinDuplicado = lista.filter((item) => item.url !== nuevo.url);
    if (sinDuplicado.length >= MAX_COMPETIDORES) sinDuplicado.shift();
    sinDuplicado.push(nuevo);

    return guardar(sinDuplicado);
};

const descartar = async (competidor) => {
    const url = String(competidor?.url ?? '').trim();
    if (!esUrlSegura(url)) return null;

    const lista = await listar();
    return guardar(lista.filter((item) => item.url !== url));
};

module.exports = {
    listar,
    aprobar,
    descartar,
    parsearLista,
    normalizarCompetidor,
    esUrlSegura,
    MAX_COMPETIDORES
};
