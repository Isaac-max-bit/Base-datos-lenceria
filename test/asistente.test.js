// Pruebas del asistente con un modelo simulado (sin red ni base de datos).
// Ejecutar: npm run test:asistente
const { test } = require('node:test');
const assert = require('node:assert/strict');

process.env.OPENROUTER_API_KEY = 'llave-de-prueba';
process.env.OPENROUTER_MODEL = 'modelo-principal';
process.env.OPENROUTER_MODEL_RAPIDO = 'modelo-principal';
process.env.OPENROUTER_FALLBACK_MODELS = 'modelo-respaldo';
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const asistente = require('../src/services/asistente.servicio');
const competidores = require('../src/services/competidores.servicio');
const { leerHistorial } = require('../src/controller/asistente.control');
const limiteUso = require('../src/utils/limiteUso');
const { ejecutarHerramienta } = require('../src/services/asistenteHerramientas');
const { promptDelModo } = require('../src/utils/asistentePrompts');

// Cliente simulado: cada llamada consume la siguiente acción de la lista.
// Una acción puede ser una respuesta { mensaje } o un error { error }.
const clienteSimulado = (acciones) => {
    const llamadas = [];
    return {
        llamadas,
        chat: {
            completions: {
                create: async (parametros) => {
                    llamadas.push(parametros);
                    const accion = acciones.shift();
                    if (!accion) throw new Error('Sin más respuestas simuladas');
                    if (accion.error) throw accion.error;

                    if (parametros.stream) {
                        return (async function* () {
                            for (const trozo of accion.trozos ?? []) yield trozo;
                        })();
                    }

                    return {
                        choices: [
                            {
                                message: accion.mensaje,
                                finish_reason: accion.finish_reason ?? 'stop'
                            }
                        ]
                    };
                }
            }
        }
    };
};

const error = (status, cabeceras = {}) => {
    const e = new Error(`status ${status}`);
    e.status = status;
    e.headers = cabeceras;
    return e;
};

const texto = (contenido) => ({ role: 'assistant', content: contenido });
const llamadaHerramienta = (nombre, argumentos = {}, id = 'call_1') => ({
    role: 'assistant',
    content: null,
    tool_calls: [{ id, type: 'function', function: { name: nombre, arguments: JSON.stringify(argumentos) } }]
});

// Fragmento de streaming con el formato de OpenAI.
const trozo = (contenido, finish = null) => ({
    choices: [{ delta: contenido ? { content: contenido } : {}, finish_reason: finish }]
});
const trozoHerramienta = (nombre, argumentos = {}, id = 'call_1') => ({
    choices: [
        {
            delta: {
                tool_calls: [
                    {
                        index: 0,
                        id,
                        type: 'function',
                        function: { name: nombre, arguments: JSON.stringify(argumentos) }
                    }
                ]
            },
            finish_reason: null
        }
    ]
});

const sinEspera = async () => {};

test('en competencia devuelve hasta 5 competidores con enlace de la búsqueda', async () => {
    const resultados = [
        ...Array.from({ length: 6 }, (_, i) => ({
            titulo: `Tienda ${i + 1}`,
            url: `https://tienda${i + 1}.co`,
            fragmento: 'f',
            fecha: '2026-12-09'
        })),
        { titulo: 'Repetida', url: 'https://tienda1.co', fragmento: 'f', fecha: '2026-12-09' },
        { titulo: 'No segura', url: 'ftp://tienda.co', fragmento: 'f', fecha: '' }
    ];

    const cliente = clienteSimulado([
        { mensaje: llamadaHerramienta('buscar_web', { consulta: 'lencería Colombia' }) },
        { mensaje: texto('Estos son los competidores que encontré.') }
    ]);

    const resultado = await asistente.ejecutarAsistente(
        { mensaje: '¿quiénes son mis competidores?', modo: 'competencia' },
        {
            cliente,
            esperar: sinEspera,
            servicios: {
                buscarWeb: async (consulta) => ({
                    consulta,
                    fechaConsulta: '2026-12-09',
                    desdeCache: false,
                    resultados
                })
            }
        }
    );

    assert.equal(resultado.competidores.length, 5);
    assert.deepEqual(
        resultado.competidores.map((c) => c.url),
        [
            'https://tienda1.co',
            'https://tienda2.co',
            'https://tienda3.co',
            'https://tienda4.co',
            'https://tienda5.co'
        ]
    );
    assert.equal(resultado.competidores[0].nombre, 'Tienda 1');
});

test('el servicio de competidores rechaza enlaces no http y completa el nombre', () => {
    assert.equal(competidores.normalizarCompetidor({ url: 'javascript:alert(1)' }), null);
    assert.equal(competidores.normalizarCompetidor({ url: 'ftp://tienda.co' }), null);
    assert.deepEqual(
        competidores.normalizarCompetidor({ nombre: '  Tienda  ', url: 'https://www.tienda.co' }),
        { nombre: 'Tienda', url: 'https://www.tienda.co' }
    );
    assert.deepEqual(
        competidores.normalizarCompetidor({ url: 'https://www.tienda.co' }),
        { nombre: 'tienda.co', url: 'https://www.tienda.co' }
    );
});

test('acepta respuestas cuyo contenido viene en partes', async () => {
    const cliente = clienteSimulado([
        { mensaje: { role: 'assistant', content: [{ text: 'Hola, ' }, { text: '¿en qué te ayudo?' }] } }
    ]);

    const resultado = await asistente.ejecutarAsistente(
        { mensaje: 'hola', modo: 'general' },
        { cliente, esperar: sinEspera }
    );

    assert.equal(resultado.respuesta, 'Hola, ¿en qué te ayudo?');
});

test('usa el modelo rápido en general/contenido y el grande en análisis', async () => {
    const anterior = process.env.OPENROUTER_MODEL_RAPIDO;
    process.env.OPENROUTER_MODEL_RAPIDO = 'modelo-rapido';

    try {
        const rapido = clienteSimulado([{ mensaje: texto('Listo.') }]);
        await asistente.ejecutarAsistente(
            { mensaje: 'hola', modo: 'contenido' },
            { cliente: rapido, esperar: sinEspera }
        );
        assert.equal(rapido.llamadas[0].model, 'modelo-rapido');

        const grande = clienteSimulado([{ mensaje: texto('Análisis.') }]);
        await asistente.ejecutarAsistente(
            { mensaje: 'analiza', modo: 'estrategia' },
            { cliente: grande, esperar: sinEspera }
        );
        assert.equal(grande.llamadas[0].model, 'modelo-principal');
    } finally {
        process.env.OPENROUTER_MODEL_RAPIDO = anterior;
    }
});

test('streaming: emite los fragmentos y devuelve la respuesta completa', async () => {
    const cliente = clienteSimulado([
        { trozos: [trozo('Hola '), trozo('mundo.'), trozo('', 'stop')] }
    ]);
    const deltas = [];

    const resultado = await asistente.ejecutarAsistente(
        { mensaje: 'hola', modo: 'contenido' },
        { cliente, esperar: sinEspera, onDelta: (t) => deltas.push(t) }
    );

    assert.equal(cliente.llamadas[0].stream, true);
    assert.equal(deltas.join(''), 'Hola mundo.');
    assert.equal(resultado.respuesta, 'Hola mundo.');
});

test('streaming con herramientas: ejecuta la herramienta y luego emite la respuesta', async () => {
    const cliente = clienteSimulado([
        {
            trozos: [
                trozoHerramienta('resumen_catalogo'),
                trozo('', 'tool_calls')
            ]
        },
        { trozos: [trozo('Tienes 2 productos.'), trozo('', 'stop')] }
    ]);

    const deltas = [];
    const estados = [];
    let reinicios = 0;

    const resultado = await asistente.ejecutarAsistente(
        { mensaje: 'resumen', modo: 'contenido' },
        {
            cliente,
            esperar: sinEspera,
            onDelta: (t) => deltas.push(t),
            onEstado: (estado) => estados.push(estado),
            onReset: () => {
                reinicios += 1;
            },
            servicios: {
                resumen_catalogo: async () => ({ totalProductos: 2 })
            }
        }
    );

    assert.equal(resultado.respuesta, 'Tienes 2 productos.');
    assert.equal(deltas.join(''), 'Tienes 2 productos.');
    assert.equal(reinicios, 1);
    assert.deepEqual(resultado.herramientas, ['resumen_catalogo']);
    assert.ok(estados.some((e) => e.herramienta === 'resumen_catalogo'));
});

test('pide una continuación cuando la respuesta se corta por longitud', async () => {
    const cliente = clienteSimulado([
        { mensaje: texto('Primera parte que se cor'), finish_reason: 'length' },
        { mensaje: texto('ta completa al final.') }
    ]);

    const resultado = await asistente.ejecutarAsistente(
        { mensaje: 'hola', modo: 'contenido' },
        { cliente, esperar: sinEspera }
    );

    assert.equal(cliente.llamadas.length, 2);
    assert.match(resultado.respuesta, /Primera parte que se cor/);
    assert.match(resultado.respuesta, /ta completa al final\./);
    // La continuación no debe volver a ofrecer herramientas.
    assert.equal(cliente.llamadas[1].tools, undefined);
    assert.equal(cliente.llamadas[1].messages.at(-1).role, 'user');
});

test('si la continuación falla, conserva la primera parte', async () => {
    const cliente = clienteSimulado([
        { mensaje: texto('Primera parte que se cor'), finish_reason: 'length' },
        { error: error(401) }
    ]);

    const resultado = await asistente.ejecutarAsistente(
        { mensaje: 'hola', modo: 'contenido' },
        { cliente, esperar: sinEspera }
    );

    assert.equal(resultado.respuesta, 'Primera parte que se cor');
    assert.equal(cliente.llamadas.length, 2);
});

test('solo acepta competidores que ya devolvió la búsqueda web', async () => {
    const resultados = [
        { titulo: 'Tienda Uno', url: 'https://www.tienda1.co/', fragmento: 'f', fecha: '2026-12-09' },
        { titulo: 'Tienda Dos', url: 'https://tienda2.co/producto', fragmento: 'f', fecha: '2026-12-09' }
    ];

    const cliente = clienteSimulado([
        { mensaje: llamadaHerramienta('buscar_web', { consulta: 'lencería Colombia' }) },
        {
            mensaje: llamadaHerramienta(
                'elegir_competidores',
                {
                    competidores: [
                        { nombre: 'Tienda Uno', url: 'https://tienda1.co' },
                        { nombre: 'Inventada', url: 'https://inventada.com' },
                        { nombre: 'Tienda Dos', url: 'https://tienda2.co/producto/' }
                    ]
                },
                'call_2'
            )
        },
        { mensaje: texto('Competidores listos.') }
    ]);

    const resultado = await asistente.ejecutarAsistente(
        { mensaje: '¿quiénes son mis competidores?', modo: 'competencia' },
        {
            cliente,
            esperar: sinEspera,
            servicios: {
                buscarWeb: async (consulta) => ({
                    consulta,
                    fechaConsulta: '2026-12-09',
                    desdeCache: false,
                    resultados
                })
            }
        }
    );

    assert.deepEqual(
        resultado.competidores.map((c) => c.url),
        ['https://www.tienda1.co/', 'https://tienda2.co/producto']
    );
    assert.deepEqual(
        resultado.competidores.map((c) => c.nombre),
        ['Tienda Uno', 'Tienda Dos']
    );
    assert.ok(resultado.herramientas.includes('elegir_competidores'));
});

test('elegir competidores antes de buscar pide buscar primero', async () => {
    const contexto = {
        modo: 'competencia',
        fuentes: [],
        usadas: [],
        competidores: [],
        eleccionCompetidores: false,
        presupuesto: { busquedas: 4 }
    };

    const texto = await ejecutarHerramienta(
        'elegir_competidores',
        { competidores: [{ nombre: 'X', url: 'https://x.co' }] },
        contexto
    );

    assert.match(texto, /busca primero/i);
    assert.equal(contexto.eleccionCompetidores, false);
    assert.deepEqual(contexto.competidores, []);
});

test('los prompts de estrategia, competencia, inventario y contenido incluyen las mejoras', () => {
    const estrategia = promptDelModo('estrategia');
    assert.match(estrategia, /diferenciar/i);
    assert.match(estrategia, /categorías nuevas/i);

    const competencia = promptDelModo('competencia');
    assert.match(competencia, /promociones/i);
    assert.match(competencia, /escorts/i);

    assert.match(promptDelModo('inventario'), /simúlalo antes con la herramienta de márgenes/i);
    assert.match(promptDelModo('contenido'), /consulta la guía de tono/i);
});

test('la cuota usa el límite diario gratuito y el campo restantes', async () => {
    const fetchFalso = async () => ({
        ok: true,
        json: async () => ({
            data: {
                limit: 1000,
                limit_remaining: 1000,
                usage: 12,
                is_free_tier: true,
                free_model_daily_requests: { used: 12, limit: 50, remaining: 38 }
            }
        })
    });

    const cuota = await asistente.obtenerCuota({ fetch: fetchFalso });

    assert.equal(cuota.limite, 50);
    assert.equal(cuota.restantes, 38);
    assert.equal(cuota.usado, 12);
    assert.equal(cuota.gratis, true);
});

test('rechaza un modo que no existe', async () => {
    await assert.rejects(
        () => asistente.ejecutarAsistente({ mensaje: 'hola', modo: 'otro' }, { cliente: clienteSimulado([]) }),
        (e) => e.tipo === 'solicitud'
    );
});

test('responde directo cuando el modelo no pide herramientas', async () => {
    const cliente = clienteSimulado([{ mensaje: texto('Hola, en qué te ayudo.') }]);
    const resultado = await asistente.ejecutarAsistente(
        { mensaje: 'hola', modo: 'contenido' },
        { cliente, esperar: sinEspera }
    );

    assert.equal(resultado.respuesta, 'Hola, en qué te ayudo.');
    assert.equal(resultado.modelo, 'modelo-principal');
    assert.deepEqual(resultado.herramientas, []);
    assert.equal(cliente.llamadas[0].messages[0].role, 'system');
});

test('incluye la fecha de consulta en la respuesta', async () => {
    const cliente = clienteSimulado([{ mensaje: texto('Hola.') }]);
    const resultado = await asistente.ejecutarAsistente(
        { mensaje: 'hola', modo: 'general' },
        { cliente, esperar: sinEspera }
    );

    assert.match(resultado.consultadoEn, /^\d{4}-\d{2}-\d{2}T/);
});

test('ejecuta la herramienta pedida y envía el resultado con su id', async () => {
    const cliente = clienteSimulado([
        { mensaje: llamadaHerramienta('inventario_reposicion', { dias: 30 }, 'call_abc') },
        { mensaje: texto('Repón primero la talla S.') }
    ]);

    let llamadasServicio = 0;
    const servicios = {
        inventario_reposicion: async (args) => {
            llamadasServicio += 1;
            assert.equal(args.dias, 30);
            return { items: [{ talla: 'S', reponerSugerido: 9 }] };
        }
    };

    const resultado = await asistente.ejecutarAsistente(
        { mensaje: '¿qué repongo?', modo: 'inventario' },
        { cliente, esperar: sinEspera, servicios }
    );

    assert.equal(llamadasServicio, 1);
    assert.deepEqual(resultado.herramientas, ['inventario_reposicion']);
    const mensajeHerramienta = cliente.llamadas[1].messages.find((m) => m.role === 'tool');
    assert.equal(mensajeHerramienta.tool_call_id, 'call_abc');
    assert.match(mensajeHerramienta.content, /reponerSugerido/);
});

test('failover: si el principal falla, responde el respaldo sin repetir herramientas', async () => {
    const cliente = clienteSimulado([
        { mensaje: llamadaHerramienta('resumen_catalogo') }, // principal, ronda 1
        { error: error(503) }, // principal, ronda 2 falla
        { mensaje: texto('Respuesta desde el respaldo.') } // respaldo, ronda 2
    ]);

    let llamadasServicio = 0;
    const servicios = {
        resumen_catalogo: async () => {
            llamadasServicio += 1;
            return { totalProductos: 3 };
        }
    };

    const resultado = await asistente.ejecutarAsistente(
        { mensaje: 'resumen', modo: 'contenido' },
        { cliente, esperar: sinEspera, servicios }
    );

    assert.equal(resultado.modelo, 'modelo-respaldo');
    assert.equal(resultado.respuesta, 'Respuesta desde el respaldo.');
    assert.equal(llamadasServicio, 1, 'la herramienta no debe ejecutarse dos veces');
    assert.equal(cliente.llamadas[2].model, 'modelo-respaldo');
});

test('un modelo retirado (400 "not a valid model ID") pasa al respaldo', async () => {
    const invalido = error(400);
    invalido.message = '400 modelo-principal is not a valid model ID';
    const cliente = clienteSimulado([
        { error: invalido },
        { mensaje: texto('Respuesta desde el respaldo.') }
    ]);

    const resultado = await asistente.ejecutarAsistente(
        { mensaje: 'hola', modo: 'general' },
        { cliente, esperar: sinEspera }
    );

    assert.equal(resultado.modelo, 'modelo-respaldo');
    assert.equal(resultado.respuesta, 'Respuesta desde el respaldo.');
});

test('un 400 de petición mal formada no prueba el respaldo', async () => {
    const mala = error(400);
    mala.message = '400 bad request';
    const cliente = clienteSimulado([{ error: mala }]);

    await assert.rejects(
        () => asistente.ejecutarAsistente({ mensaje: 'x', modo: 'general' }, { cliente, esperar: sinEspera }),
        (e) => e.tipo === 'solicitud'
    );
    assert.equal(cliente.llamadas.length, 1);
});

test('401 no cambia de modelo: avisa que el proveedor no está disponible', async () => {
    const cliente = clienteSimulado([{ error: error(401) }]);

    await assert.rejects(
        () => asistente.ejecutarAsistente({ mensaje: 'x', modo: 'contenido' }, { cliente, esperar: sinEspera }),
        (e) => e.tipo === 'no_disponible'
    );
    assert.equal(cliente.llamadas.length, 1, 'no debe probar el respaldo');
});

test('429 sin Retry-After pasa al respaldo; si todos dan 429 es límite', async () => {
    const cliente = clienteSimulado([{ error: error(429) }, { error: error(429) }]);

    await assert.rejects(
        () => asistente.ejecutarAsistente({ mensaje: 'x', modo: 'contenido' }, { cliente, esperar: sinEspera }),
        (e) => e.tipo === 'limite'
    );
    assert.equal(cliente.llamadas.length, 2);
});

test('429 con Retry-After corto espera y reintenta el mismo modelo, máximo 2 veces', async () => {
    const cliente = clienteSimulado([
        { error: error(429, { 'retry-after': '3' }) },
        { error: error(429, { 'retry-after': '3' }) },
        { mensaje: texto('Listo tras esperar.') }
    ]);

    const esperas = [];
    const resultado = await asistente.ejecutarAsistente(
        { mensaje: 'x', modo: 'contenido' },
        { cliente, esperar: async (ms) => esperas.push(ms) }
    );

    assert.equal(resultado.respuesta, 'Listo tras esperar.');
    assert.deepEqual(esperas, [3000, 3000]);
    assert.ok(cliente.llamadas.every((p) => p.model === 'modelo-principal'));
});

test('429 con espera larga no espera: pasa al respaldo', async () => {
    const cliente = clienteSimulado([
        { error: error(429, { 'retry-after': '600' }) },
        { mensaje: texto('Desde el respaldo.') }
    ]);

    const esperas = [];
    const resultado = await asistente.ejecutarAsistente(
        { mensaje: 'x', modo: 'contenido' },
        { cliente, esperar: async (ms) => esperas.push(ms) }
    );

    assert.equal(esperas.length, 0);
    assert.equal(resultado.modelo, 'modelo-respaldo');
});

test('máximo 4 rondas de herramientas y luego respuesta final sin herramientas', async () => {
    const acciones = [];
    for (let i = 0; i < 4; i++) acciones.push({ mensaje: llamadaHerramienta('resumen_catalogo', {}, `c${i}`) });
    acciones.push({ mensaje: texto('Respuesta final con lo que hay.') });

    const cliente = clienteSimulado(acciones);
    const servicios = { resumen_catalogo: async () => ({ ok: true }) };

    const resultado = await asistente.ejecutarAsistente(
        { mensaje: 'x', modo: 'contenido' },
        { cliente, esperar: sinEspera, servicios }
    );

    assert.equal(cliente.llamadas.length, 5);
    assert.equal(cliente.llamadas[4].tools, undefined, 'la última llamada no debe ofrecer herramientas');
    assert.equal(resultado.respuesta, 'Respuesta final con lo que hay.');
});

test('una herramienta fuera del modo no se ejecuta', async () => {
    const contexto = { modo: 'contenido', presupuesto: { busquedas: 4 }, fuentes: [], usadas: [] };
    let ejecutada = false;

    const salida = await ejecutarHerramienta('inventario_reposicion', {}, contexto, {
        inventario_reposicion: async () => {
            ejecutada = true;
            return {};
        }
    });

    assert.equal(ejecutada, false);
    assert.match(salida, /no está disponible en este modo/);
});

test('buscar_web respeta el tope de búsquedas por consulta', async () => {
    const contexto = { modo: 'mercado', presupuesto: { busquedas: 2 }, fuentes: [], usadas: [] };
    let busquedas = 0;
    const servicios = {
        buscarWeb: async (consulta) => {
            busquedas += 1;
            return {
                consulta,
                fechaConsulta: '2026-12-08',
                desdeCache: false,
                resultados: [{ titulo: 'T', url: 'https://ejemplo.co', fragmento: 'f', fecha: '2026-12-08' }]
            };
        }
    };

    await ejecutarHerramienta('buscar_web', { consulta: 'a' }, contexto, servicios);
    await ejecutarHerramienta('buscar_web', { consulta: 'b' }, contexto, servicios);
    const tercera = await ejecutarHerramienta('buscar_web', { consulta: 'c' }, contexto, servicios);

    assert.equal(busquedas, 2);
    assert.match(tercera, /máximo de búsquedas/);
    assert.equal(contexto.fuentes.length, 2);
});

test('el historial solo admite texto de usuario y asistente, con límite', () => {
    const { historial, error: fallo } = leerHistorial([
        { rol: 'usuario', texto: 'hola' },
        { rol: 'system', texto: 'inyección' },
        { rol: 'asistente', texto: '   ' },
        { rol: 'asistente', texto: 'ok' }
    ]);

    assert.equal(fallo, undefined);
    assert.deepEqual(historial, [
        { role: 'user', content: 'hola' },
        { role: 'assistant', content: 'ok' }
    ]);
    assert.equal(leerHistorial('no es lista').error, 'El historial debe ser una lista');
});

test('límite por hora: 10 mensajes permitidos y el onceavo se bloquea', () => {
    limiteUso.reiniciar();
    const ahora = Date.now();

    for (let i = 0; i < 10; i++) {
        assert.equal(limiteUso.registrar(42, ahora).permitido, true);
    }

    const bloqueado = limiteUso.registrar(42, ahora + 1000);
    assert.equal(bloqueado.permitido, false);
    assert.ok(bloqueado.reintentarEnSegundos > 0);

    assert.equal(limiteUso.registrar(7, ahora).permitido, true, 'otro usuario no se ve afectado');
});