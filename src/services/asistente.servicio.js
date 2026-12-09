// ============================================================
// SERVICIO DEL ASISTENTE DE NEGOCIOS (OpenRouter)
//
// - Cliente del paquete "openai" apuntando a OpenRouter.
// - Failover automático: OPENROUTER_MODEL y luego OPENROUTER_FALLBACK_MODELS.
//   Solo se cambia de modelo ante fallos del proveedor (no ante errores de
//   la petición ni de saldo).
// - Ciclo de herramientas con máximo 4 rondas. Las herramientas se ejecutan
//   una sola vez por respuesta del modelo; un failover repite solo la llamada
//   al modelo, nunca una herramienta ya ejecutada.
// - Reintentos ante 429 solo si el proveedor indica cuándo volver a intentar
//   (cabecera Retry-After corta). El SDK no reintenta solo (maxRetries: 0)
//   para que cada reintento lo controle este archivo.
// ============================================================

const { OpenAI } = require('openai');
const { promptDelModo, MODOS } = require('../utils/asistentePrompts');
const {
    definicionesDelModo,
    ejecutarHerramienta,
    guardarInformeMercado
} = require('./asistenteHerramientas');

const MAX_RONDAS_HERRAMIENTAS = 4;
const MAX_HERRAMIENTAS_POR_RONDA = 4;
const MAX_TOKENS_RESPUESTA = 1500;
const TIMEOUT_MS = 60000;
const MAX_ESPERA_429_S = 20;
const MAX_REINTENTOS_429 = 2;
const MODELO_PREDETERMINADO = 'nvidia/nemotron-3-ultra-550b-a55b:free';
const BASE_PREDETERMINADA = 'https://openrouter.ai/api/v1';

// Error que el controlador traduce a un mensaje claro para el usuario.
class ErrorAsistente extends Error {
    constructor(tipo, mensaje, detalle = null) {
        super(mensaje);
        this.name = 'ErrorAsistente';
        this.tipo = tipo; // 'limite' | 'no_configurado' | 'no_disponible' | 'solicitud'
        this.detalle = detalle;
    }
}

const configuracion = () => {
    const principal = process.env.OPENROUTER_MODEL || MODELO_PREDETERMINADO;
    const respaldos = (process.env.OPENROUTER_FALLBACK_MODELS || '')
        .split(',')
        .map((m) => m.trim())
        .filter(Boolean);

    return {
        llave: process.env.OPENROUTER_API_KEY,
        base: (process.env.OPENROUTER_BASE_URL || BASE_PREDETERMINADA).replace(/\/+$/, ''),
        modelos: [...new Set([principal, ...respaldos])],
        maxBusquedas: Math.min(4, Math.max(1, Number(process.env.ASISTENTE_MAX_BUSQUEDAS) || 4))
    };
};

const crearCliente = (cfg) =>
    new OpenAI({
        apiKey: cfg.llave,
        baseURL: cfg.base,
        timeout: TIMEOUT_MS,
        maxRetries: 0,
        defaultHeaders: { 'X-Title': 'MarketHub Asistente' }
    });

// Lee la cabecera Retry-After (segundos) de un error del SDK, si existe.
const esperaIndicada = (error) => {
    const cabeceras = error?.headers;
    const valor =
        typeof cabeceras?.get === 'function'
            ? cabeceras.get('retry-after')
            : cabeceras?.['retry-after'];
    const segundos = Number(valor);
    return Number.isFinite(segundos) && segundos > 0 ? segundos : null;
};

const esperar = (ms) => new Promise((resolver) => setTimeout(resolver, ms));

// Llama al modelo con failover entre modelos y reintentos acotados ante 429.
// Devuelve { respuesta, modelo }. Lanza ErrorAsistente si nadie responde.
const llamarModelo = async (cliente, modelos, parametros, deps = {}) => {
    const esperarFn = deps.esperar ?? esperar;
    let todosLimitados = true;
    let ultimoDetalle = null;

    for (const modelo of modelos) {
        let reintentos429 = 0;

        for (;;) {
            try {
                const respuesta = await cliente.chat.completions.create({ ...parametros, model: modelo });
                const mensaje = respuesta?.choices?.[0]?.message;

                if (!mensaje) throw new Error('El modelo devolvió una respuesta vacía');

                return { respuesta, modelo };
            } catch (error) {
                ultimoDetalle = `${modelo}: ${error?.status ?? 'sin estado'} ${error?.message ?? ''}`;
                console.warn('Asistente, fallo de modelo:', ultimoDetalle);

                // Saldo insuficiente o llave inválida: cambiar de modelo no ayuda.
                if (error?.status === 401 || error?.status === 402) {
                    throw new ErrorAsistente(
                        'no_disponible',
                        'El asistente no puede usar el proveedor de IA en este momento. Avisa al administrador.',
                        ultimoDetalle
                    );
                }

                // Errores de la petición: no se reintenta con otro modelo.
                if (error?.status === 400 || error?.status === 422) {
                    throw new ErrorAsistente('solicitud', 'No se pudo procesar la solicitud.', ultimoDetalle);
                }

                if (error?.status === 429) {
                    const espera = esperaIndicada(error);
                    // Solo se espera cuando el proveedor indica un tiempo corto (límite por minuto).
                    if (espera !== null && espera <= MAX_ESPERA_429_S && reintentos429 < MAX_REINTENTOS_429) {
                        reintentos429 += 1;
                        await esperarFn(espera * 1000);
                        continue;
                    }
                    break; // Pasa al siguiente modelo.
                }

                // Otros fallos del proveedor (5xx, timeout, red, modelo retirado): siguiente modelo.
                // Cualquiera de ellos impide decir que el problema es solo de límite.
                todosLimitados = false;
                break;
            }
        }
    }

    if (todosLimitados) {
        throw new ErrorAsistente(
            'limite',
            'Se alcanzó el límite de uso del asistente. Intenta más tarde.',
            ultimoDetalle
        );
    }

    throw new ErrorAsistente(
        'no_disponible',
        'El asistente no está disponible en este momento. Intenta de nuevo en unos minutos.',
        ultimoDetalle
    );
};

const textoDe = (mensaje) => (typeof mensaje?.content === 'string' ? mensaje.content.trim() : '');

// Ejecuta una consulta del asistente.
// opciones: { mensaje, modo, historial }; deps (solo pruebas): { cliente, esperar, servicios }.
const ejecutarAsistente = async ({ mensaje, modo, historial = [] }, deps = {}) => {
    if (!MODOS.includes(modo)) throw new ErrorAsistente('solicitud', 'Modo no válido');

    const cfg = configuracion();

    if (!cfg.llave && !deps.cliente) {
        throw new ErrorAsistente('no_configurado', 'El asistente no está configurado (falta OPENROUTER_API_KEY).');
    }

    const cliente = deps.cliente ?? crearCliente(cfg);
    const definiciones = definicionesDelModo(modo);

    const contexto = {
        modo,
        presupuesto: { busquedas: cfg.maxBusquedas },
        fuentes: [],
        usadas: []
    };

    const mensajes = [
        { role: 'system', content: promptDelModo(modo) },
        ...historial,
        { role: 'user', content: mensaje }
    ];

    const terminar = async (modelo, mensajeModelo) => {
        const texto =
            textoDe(mensajeModelo) ||
            'No pude generar una respuesta con los datos disponibles. Intenta reformular la pregunta.';

        const resultado = {
            respuesta: texto,
            modelo,
            modo,
            herramientas: [...new Set(contexto.usadas)],
            fuentes: contexto.fuentes
        };

        if (modo === 'mercado' && contexto.fuentes.length > 0) {
            // Informe reutilizable por 7 días (lo lee el modo estrategia).
            await guardarInformeMercado({
                respuesta: texto,
                fuentes: contexto.fuentes,
                fechaConsulta: new Date().toISOString().slice(0, 10),
                modelo
            });
        }

        return resultado;
    };

    for (let ronda = 0; ronda < MAX_RONDAS_HERRAMIENTAS; ronda++) {
        const { respuesta, modelo } = await llamarModelo(
            cliente,
            cfg.modelos,
            {
                messages: mensajes,
                tools: definiciones,
                tool_choice: 'auto',
                max_tokens: MAX_TOKENS_RESPUESTA
            },
            deps
        );

        const mensajeModelo = respuesta.choices[0].message;
        const llamadas = (mensajeModelo.tool_calls ?? []).slice(0, MAX_HERRAMIENTAS_POR_RONDA);

        if (llamadas.length === 0) return terminar(modelo, mensajeModelo);

        mensajes.push({
            role: 'assistant',
            content: mensajeModelo.content ?? null,
            tool_calls: llamadas
        });

        for (const llamada of llamadas) {
            let argumentos = {};
            try {
                argumentos = JSON.parse(llamada.function?.arguments || '{}');
            } catch {
                argumentos = {};
            }

            const contenido = await ejecutarHerramienta(
                llamada.function?.name,
                argumentos,
                contexto,
                deps.servicios ?? {}
            );

            mensajes.push({ role: 'tool', tool_call_id: llamada.id, content: contenido });
        }
    }

    // Se agotaron las rondas: pedir la respuesta final sin herramientas.
    mensajes.push({
        role: 'user',
        content: 'Responde ahora con los datos que ya tienes. No pidas más herramientas.'
    });

    const { respuesta, modelo } = await llamarModelo(
        cliente,
        cfg.modelos,
        { messages: mensajes, max_tokens: MAX_TOKENS_RESPUESTA },
        deps
    );

    return terminar(modelo, respuesta.choices[0].message);
};

// ------------------------------------------------------------
// Cuota diaria con GET /key (caché de 60 s para no consultarla en cada mensaje)
// ------------------------------------------------------------

let cuotaEnCache = null;
const CUOTA_TTL_MS = 60000;

const obtenerCuota = async (deps = {}) => {
    if (cuotaEnCache && Date.now() - cuotaEnCache.en < CUOTA_TTL_MS) return cuotaEnCache.datos;

    const cfg = configuracion();
    if (!cfg.llave) return null;

    try {
        const respuesta = await (deps.fetch ?? fetch)(`${cfg.base}/key`, {
            headers: { Authorization: `Bearer ${cfg.llave}` },
            signal: AbortSignal.timeout(10000)
        });

        if (!respuesta.ok) throw new Error(`GET /key respondió ${respuesta.status}`);

        const { data } = await respuesta.json();
        const datos = {
            limite: data?.limit ?? null,
            restante: data?.limit_remaining ?? data?.remaining ?? null,
            usado: data?.usage ?? null,
            gratis: Boolean(data?.is_free_tier),
            consultadoEn: new Date().toISOString()
        };

        cuotaEnCache = { en: Date.now(), datos };
        return datos;
    } catch (error) {
        console.warn('No se pudo consultar la cuota del asistente:', error.message);
        return null;
    }
};

module.exports = {
    ejecutarAsistente,
    obtenerCuota,
    ErrorAsistente,
    configuracion,
    MAX_RONDAS_HERRAMIENTAS
};