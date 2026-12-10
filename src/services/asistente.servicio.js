// ============================================================
// SERVICIO DEL ASISTENTE DE NEGOCIOS (OpenRouter)
//
// - Cliente del paquete "openai" apuntando a OpenRouter.
// - Failover automático: modelo del modo y luego OPENROUTER_FALLBACK_MODELS.
//   Solo se cambia de modelo ante fallos del proveedor (no ante errores de
//   la petición ni de saldo).
// - Modelo rápido para "general" y "contenido" (OPENROUTER_MODEL_RAPIDO).
//   Los modos de análisis usan OPENROUTER_MODEL.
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
const MAX_TOKENS_RESPUESTA = 2000;
const TIMEOUT_MS = 60000;
const MAX_ESPERA_429_S = 20;
const MAX_REINTENTOS_429 = 2;
const MODELO_PREDETERMINADO = 'nvidia/nemotron-3-ultra-550b-a55b:free';
const MODELO_RAPIDO_PREDETERMINADO = 'meta/muse-ember-1.1:free';
const BASE_PREDETERMINADA = 'https://openrouter.ai/api/v1';

// Modos que no necesitan el modelo grande: preguntas generales y redacción.
const MODOS_RAPIDOS = new Set(['general', 'contenido']);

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
    const rapido = process.env.OPENROUTER_MODEL_RAPIDO || MODELO_RAPIDO_PREDETERMINADO;
    const respaldos = (process.env.OPENROUTER_FALLBACK_MODELS || '')
        .split(',')
        .map((m) => m.trim())
        .filter(Boolean);

    // El rápido va primero en los modos ligeros; si falla, se usa el grande
    // y después los respaldos. En los modos de análisis manda el grande.
    const modelosDelModo = (modo) =>
        MODOS_RAPIDOS.has(modo)
            ? [...new Set([rapido, principal, ...respaldos].filter(Boolean))]
            : [...new Set([principal, ...respaldos].filter(Boolean))];

    return {
        llave: process.env.OPENROUTER_API_KEY,
        base: (process.env.OPENROUTER_BASE_URL || BASE_PREDETERMINADA).replace(/\/+$/, ''),
        modelos: [...new Set([principal, ...respaldos])],
        modelosDelModo,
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

// OpenRouter responde 400 cuando el ID del modelo ya no existe. Ese caso sí
// debe pasar al respaldo; un 400 por una petición mal formada, no.
const esModeloInvalido = (error) =>
    error?.status === 400 &&
    /not a valid model id|model.*(not found|does not exist|unknown)/i.test(
        String(error?.message ?? '')
    );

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

                // Errores de la petición: no se reintenta con otro modelo,
                // salvo que el 400 sea porque el modelo ya no existe.
                if (
                    (error?.status === 400 || error?.status === 422) &&
                    !esModeloInvalido(error)
                ) {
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

// Acumula los fragmentos de tool_calls que llegan en el streaming.
const acumularToolCall = (acumuladas, fragmento) => {
    const indice = Number.isInteger(fragmento?.index) ? fragmento.index : acumuladas.length;
    const actual = acumuladas[indice] ?? {
        id: '',
        type: 'function',
        function: { name: '', arguments: '' }
    };

    if (fragmento?.id) actual.id = fragmento.id;
    if (fragmento?.function?.name) actual.function.name += fragmento.function.name;
    if (fragmento?.function?.arguments) actual.function.arguments += fragmento.function.arguments;

    acumuladas[indice] = actual;
};

// Igual que llamarModelo, pero con stream: emite cada fragmento de texto por
// onDelta y arma al final la misma respuesta que el modo normal.
const llamarModeloStream = async (cliente, modelos, parametros, deps = {}) => {
    const onDelta = deps.onDelta;
    const esperarFn = deps.esperar ?? esperar;
    let todosLimitados = true;
    let ultimoDetalle = null;

    for (const modelo of modelos) {
        let reintentos429 = 0;

        for (;;) {
            let texto = '';
            let emitioTexto = false;
            let finishReason = null;
            const toolCalls = [];

            try {
                const stream = await cliente.chat.completions.create({
                    ...parametros,
                    model: modelo,
                    stream: true
                });

                for await (const trozo of stream) {
                    const eleccion = trozo?.choices?.[0];
                    if (!eleccion) continue;

                    const delta = eleccion.delta ?? {};

                    if (typeof delta.content === 'string' && delta.content) {
                        texto += delta.content;
                        emitioTexto = true;
                        onDelta?.(delta.content);
                    }

                    for (const fragmento of delta.tool_calls ?? []) {
                        acumularToolCall(toolCalls, fragmento);
                    }

                    if (eleccion.finish_reason) finishReason = eleccion.finish_reason;
                }

                const llamadas = toolCalls.filter((llamada) => llamada.function.name);
                const mensaje = {
                    role: 'assistant',
                    content: texto || null,
                    ...(llamadas.length > 0 ? { tool_calls: llamadas } : {})
                };

                return {
                    respuesta: {
                        choices: [
                            {
                                message: mensaje,
                                finish_reason: finishReason ?? (llamadas.length ? 'tool_calls' : 'stop')
                            }
                        ]
                    },
                    modelo
                };
            } catch (error) {
                ultimoDetalle = `${modelo}: ${error?.status ?? 'sin estado'} ${error?.message ?? ''}`;
                console.warn('Asistente (stream), fallo de modelo:', ultimoDetalle);

                // Si ya se mostró texto, no se puede cambiar de modelo sin
                // duplicarlo: se conserva lo recibido como respuesta parcial.
                if (emitioTexto) {
                    return {
                        respuesta: {
                            choices: [
                                {
                                    message: { role: 'assistant', content: texto },
                                    finish_reason: 'stop'
                                }
                            ]
                        },
                        modelo
                    };
                }

                if (error?.status === 401 || error?.status === 402) {
                    throw new ErrorAsistente(
                        'no_disponible',
                        'El asistente no puede usar el proveedor de IA en este momento. Avisa al administrador.',
                        ultimoDetalle
                    );
                }

                if (
                    (error?.status === 400 || error?.status === 422) &&
                    !esModeloInvalido(error)
                ) {
                    throw new ErrorAsistente('solicitud', 'No se pudo procesar la solicitud.', ultimoDetalle);
                }

                if (error?.status === 429) {
                    const espera = esperaIndicada(error);
                    if (espera !== null && espera <= MAX_ESPERA_429_S && reintentos429 < MAX_REINTENTOS_429) {
                        reintentos429 += 1;
                        await esperarFn(espera * 1000);
                        continue;
                    }
                    break;
                }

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

const RESPUESTA_GENERICA =
    'No pude generar una respuesta con los datos disponibles. Intenta reformular la pregunta.';

// Si el modelo se quedó sin espacio (finish_reason "length"), pide una sola
// continuación y une las dos partes. Si la continuación falla, deja la primera.
const completarRespuesta = async (cliente, modelos, parametros, deps, primera) => {
    const { respuesta, modelo } = primera;
    const mensaje = respuesta?.choices?.[0]?.message;
    const texto = textoDe(mensaje);
    const seCorto = respuesta?.choices?.[0]?.finish_reason === 'length';

    if (!texto || !seCorto) return { texto, modelo };

    try {
        const resto = { ...parametros };
        delete resto.tools;
        delete resto.tool_choice;

        const llamar = typeof deps.onDelta === 'function' ? llamarModeloStream : llamarModelo;
        const continuacion = await llamar(
            cliente,
            modelos,
            {
                ...resto,
                messages: [
                    ...parametros.messages,
                    { role: 'assistant', content: texto },
                    {
                        role: 'user',
                        content:
                            'Continúa la respuesta exactamente donde quedaste. No repitas lo anterior y termina la idea en una o dos frases.'
                    }
                ]
            },
            deps
        );

        const texto2 = textoDe(continuacion.respuesta?.choices?.[0]?.message);
        return {
            texto: texto2 ? `${texto} ${texto2}`.trim() : texto,
            modelo: continuacion.modelo
        };
    } catch (error) {
        console.warn('No se pudo continuar la respuesta del asistente:', error.message);
        return { texto, modelo };
    }
};

// Algunos proveedores devuelven el contenido como texto y otros como una
// lista de partes. Se aceptan ambos para no perder una respuesta válida.
const textoDe = (mensaje) => {
    const contenido = mensaje?.content;
    if (typeof contenido === 'string') return contenido.trim();
    if (!Array.isArray(contenido)) return '';

    return contenido
        .map((parte) =>
            typeof parte === 'string' ? parte : parte?.text ?? ''
        )
        .join('')
        .trim();
};

// Competidores candidatos: solo enlaces http(s) que devolvió la búsqueda web.
// Se deduplican por URL y se muestran como máximo 5 por respuesta.
const MAX_COMPETIDORES = 5;

const nombreDeFuente = (titulo, url) => {
    const limpio = String(titulo ?? '').trim().slice(0, 160);
    if (limpio) return limpio;

    try {
        return new URL(url).hostname.replace(/^www\./, '');
    } catch {
        return url;
    }
};

const competidoresDeFuentes = (fuentes = []) => {
    const vistos = new Set();
    const lista = [];

    for (const fuente of fuentes) {
        const url = String(fuente?.url ?? '').trim().slice(0, 500);
        if (!/^https?:\/\/\S+$/i.test(url) || vistos.has(url)) continue;

        vistos.add(url);
        lista.push({ nombre: nombreDeFuente(fuente?.titulo, url), url });

        if (lista.length >= MAX_COMPETIDORES) break;
    }

    return lista;
};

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
    const modelos = cfg.modelosDelModo(modo);
    const usarStream = typeof deps.onDelta === 'function';
    const llamar = usarStream ? llamarModeloStream : llamarModelo;

    const contexto = {
        modo,
        presupuesto: { busquedas: cfg.maxBusquedas },
        fuentes: [],
        usadas: [],
        competidores: [],
        eleccionCompetidores: false
    };

    const mensajes = [
        { role: 'system', content: promptDelModo(modo) },
        ...historial,
        { role: 'user', content: mensaje }
    ];

    const terminar = async (modelo, mensajeModelo) => {
        const textoDirecto = textoDe(mensajeModelo);
        const texto = textoDirecto || RESPUESTA_GENERICA;

        const resultado = {
            respuesta: texto,
            modelo,
            modo,
            consultadoEn: new Date().toISOString(),
            herramientas: [...new Set(contexto.usadas)],
            fuentes: contexto.fuentes
        };

        if (modo === 'competencia') {
            resultado.competidores = contexto.eleccionCompetidores
                ? contexto.competidores
                : competidoresDeFuentes(contexto.fuentes);
        }

        // Solo se guarda un informe con respuesta real: una respuesta genérica
        // (por ejemplo, tras un fallo del modelo) no debe quedar en caché.
        if (
            textoDirecto &&
            (modo === 'mercado' || modo === 'competencia') &&
            contexto.fuentes.length > 0
        ) {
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
        const parametros = {
            messages: mensajes,
            tools: definiciones,
            tool_choice: 'auto',
            max_tokens: MAX_TOKENS_RESPUESTA
        };

        const { respuesta, modelo } = await llamar(cliente, modelos, parametros, deps);
        const mensajeModelo = respuesta.choices[0].message;
        const llamadas = (mensajeModelo.tool_calls ?? []).slice(0, MAX_HERRAMIENTAS_POR_RONDA);

        if (llamadas.length === 0) {
            const final = await completarRespuesta(cliente, modelos, parametros, deps, {
                respuesta,
                modelo
            });
            return terminar(final.modelo, { content: final.texto });
        }

        // Si el modelo escribió algo antes de decidir usar herramientas, se
        // descarta en la interfaz para no duplicar texto entre rondas.
        if (usarStream) deps.onReset?.();

        mensajes.push({
            role: 'assistant',
            content: mensajeModelo.content ?? null,
            tool_calls: llamadas
        });

        const ejecutarLlamada = async (llamada) => {
            let argumentos = {};
            try {
                argumentos = JSON.parse(llamada.function?.arguments || '{}');
            } catch {
                argumentos = {};
            }

            if (usarStream) {
                deps.onEstado?.({
                    estado: 'herramientas',
                    herramienta: llamada.function?.name ?? ''
                });
            }

            const contenido = await ejecutarHerramienta(
                llamada.function?.name,
                argumentos,
                contexto,
                deps.servicios ?? {}
            );

            return { llamada, contenido };
        };

        // elegir_competidores necesita que buscar_web ya haya llenado las
        // fuentes; en ese caso se ejecuta en orden. Las demás herramientas
        // independientes se ejecutan en paralelo para ahorrar tiempo.
        const dependeDeBusqueda = llamadas.some(
            (llamada) => llamada.function?.name === 'elegir_competidores'
        );
        const ordenadas = dependeDeBusqueda
            ? [...llamadas].sort(
                  (a, b) =>
                      Number(b.function?.name === 'buscar_web') -
                      Number(a.function?.name === 'buscar_web')
              )
            : llamadas;

        const resultados = dependeDeBusqueda
            ? await (async () => {
                  const acumulados = [];
                  for (const llamada of ordenadas) {
                      acumulados.push(await ejecutarLlamada(llamada));
                  }
                  return acumulados;
              })()
            : await Promise.all(ordenadas.map(ejecutarLlamada));

        const contenidoPorId = new Map(
            resultados.map(({ llamada, contenido }) => [llamada.id, contenido])
        );

        for (const llamada of llamadas) {
            mensajes.push({
                role: 'tool',
                tool_call_id: llamada.id,
                content: contenidoPorId.get(llamada.id) ?? '{}'
            });
        }
    }

    // Se agotaron las rondas: pedir la respuesta final sin herramientas.
    mensajes.push({
        role: 'user',
        content: 'Responde ahora con los datos que ya tienes. No pidas más herramientas.'
    });

    const parametrosFinal = {
        messages: mensajes,
        max_tokens: MAX_TOKENS_RESPUESTA
    };
    const { respuesta, modelo } = await llamar(
        cliente,
        modelos,
        parametrosFinal,
        deps
    );
    const final = await completarRespuesta(cliente, modelos, parametrosFinal, deps, {
        respuesta,
        modelo
    });

    return terminar(final.modelo, { content: final.texto });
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
        // En cuentas gratuitas, "limit_remaining" es el cupo de la llave
        // (1000), no el diario de modelos gratuitos (50). Se prefiere el
        // diario cuando el proveedor lo informa.
        const diario = data?.free_model_daily_requests;
        const datos = {
            limite: diario?.limit ?? data?.limit ?? null,
            restantes:
                diario?.remaining ??
                data?.limit_remaining ??
                data?.remaining ??
                null,
            usado: diario?.used ?? data?.usage ?? null,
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
    competidoresDeFuentes,
    MAX_RONDAS_HERRAMIENTAS
};