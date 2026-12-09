// Pruebas del asistente con un modelo simulado (sin red ni base de datos).
// Ejecutar: npm run test:asistente
const { test } = require('node:test');
const assert = require('node:assert/strict');

process.env.OPENROUTER_API_KEY = 'llave-de-prueba';
process.env.OPENROUTER_MODEL = 'modelo-principal';
process.env.OPENROUTER_FALLBACK_MODELS = 'modelo-respaldo';
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const asistente = require('../src/services/asistente.servicio');
const { leerHistorial } = require('../src/controller/asistente.control');
const limiteUso = require('../src/utils/limiteUso');
const { ejecutarHerramienta } = require('../src/services/asistenteHerramientas');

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
                    return { choices: [{ message: accion.mensaje }] };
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

const sinEspera = async () => {};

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