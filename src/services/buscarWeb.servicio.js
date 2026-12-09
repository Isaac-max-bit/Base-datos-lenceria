// ============================================================
// BÚSQUEDA WEB DEL ASISTENTE (Tavily)
// Solo devuelve título, enlace, fragmento corto y fecha. El contenido de la
// web se trata como dato no confiable: nunca se pasa como instrucción.
// Los resultados se guardan 7 días en caché para ahorrar cupo.
// ============================================================

const crypto = require('crypto');
const { leerCache, guardarCache } = require('../utils/cacheAsistente');

const TAVILY_URL = 'https://api.tavily.com/search';
const MAX_RESULTADOS = 5;
const MAX_FRAGMENTO = 300;
const TIMEOUT_MS = 15000;

const limpiarTexto = (texto, maximo) =>
    String(texto ?? '')
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maximo);

const claveConsulta = (consulta) =>
    'busqueda_' +
    crypto.createHash('sha256').update(consulta.toLowerCase().trim()).digest('hex').slice(0, 24);

const normalizarResultados = (datos, fechaConsulta) =>
    (datos?.results || []).slice(0, MAX_RESULTADOS).map((item) => ({
        titulo: limpiarTexto(item.title, 160),
        url: String(item.url || ''),
        fragmento: limpiarTexto(item.content, MAX_FRAGMENTO),
        fecha: limpiarTexto(item.published_date, 40) || fechaConsulta
    }));

// Devuelve { consulta, fechaConsulta, desdeCache, resultados }.
// Lanza error si la búsqueda falla y no hay caché.
const buscarWeb = async (consultaOriginal, deps = {}) => {
    const consulta = limpiarTexto(consultaOriginal, 120);
    if (!consulta) throw new Error('La consulta de búsqueda está vacía');

    const clave = claveConsulta(consulta);
    const enCache = await (deps.leerCache ?? leerCache)(clave);
    if (enCache) return { ...enCache, desdeCache: true };

    const llave = process.env.TAVILY_API_KEY;
    if (!llave) throw new Error('Falta TAVILY_API_KEY en el .env del backend');

    const fechaConsulta = new Date().toISOString().slice(0, 10);

    const respuesta = await (deps.fetch ?? fetch)(TAVILY_URL, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${llave}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            query: consulta,
            max_results: MAX_RESULTADOS,
            search_depth: 'basic',
            include_answer: false,
            include_raw_content: false,
            country: 'colombia'
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS)
    });

    if (!respuesta.ok) {
        throw new Error(`Tavily respondió ${respuesta.status}`);
    }

    const datos = await respuesta.json();
    const resultado = {
        consulta,
        fechaConsulta,
        resultados: normalizarResultados(datos, fechaConsulta)
    };

    await (deps.guardarCache ?? guardarCache)(clave, resultado);

    return { ...resultado, desdeCache: false };
};

module.exports = { buscarWeb, normalizarResultados, claveConsulta, limpiarTexto };