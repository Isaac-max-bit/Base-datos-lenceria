require("dotenv").config();

const PROBAR_TODOS = process.argv.includes("--todos");

const BASE = process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1";
const LLAVE = process.env.OPENROUTER_API_KEY;
const PRINCIPAL =
  process.env.OPENROUTER_MODEL || "nvidia/nemotron-3-ultra-550b-a55b:free";
const RESPALDOS = (
  process.env.OPENROUTER_FALLBACK_MODELS || "meta/muse-ember-1.1:free"
)
  .split(",")
  .map((modelo) => modelo.trim())
  .filter(Boolean);

const MAX_TOKENS = 1200;

const HERRAMIENTA = {
  type: "function",
  function: {
    name: "inventario_reposicion",
    description:
      "Devuelve las variantes (producto, talla y color) que conviene reponer primero, según el ritmo de venta.",
    parameters: {
      type: "object",
      properties: {
        dias: {
          type: "integer",
          description: "Ventana de ventas en días (7 a 365)",
        },
      },
      required: ["dias"],
    },
  },
};

const RESULTADO_EJEMPLO = {
  ventanaDias: 30,
  pedidosEnPeriodo: 24,
  datosSuficientes: true,
  items: [
    {
      nombre: "Brasier encaje",
      talla: "M",
      color: "Negro",
      stock: 2,
      ritmoDiario: 0.8,
      diasDeStock: 2.5,
      reponerSugerido: 22,
      urgencia: "critica",
    },
    {
      nombre: "Pantie algodón",
      talla: "S",
      color: "Rojo",
      stock: 0,
      ritmoDiario: 0.3,
      diasDeStock: 0,
      reponerSugerido: 9,
      urgencia: "agotado",
    },
  ],
};

const pedir = async (cuerpo) => {
  const inicio = Date.now();

  const respuesta = await fetch(`${BASE}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${LLAVE}`,
      "Content-Type": "application/json",
      "X-Title": "MarketHub Asistente",
    },
    body: JSON.stringify(cuerpo),
  });

  const texto = await respuesta.text();
  let json = null;

  try {
    json = JSON.parse(texto);
  } catch {
    /* respuesta no JSON */
  }

  return {
    estado: respuesta.status,
    json,
    texto,
    ms: Date.now() - inicio,
  };
};

const describirFallo = ({ estado, json, texto }) => {
  const detalle = json?.error?.message || texto.slice(0, 200);

  if (estado === 429) return `429: se alcanzó el límite. ${detalle}`;
  if (estado === 401)
    return `401: la llave OPENROUTER_API_KEY no es válida. ${detalle}`;
  if (estado === 402) return `402: saldo insuficiente o negativo. ${detalle}`;

  return `${estado}: ${detalle}`;
};

const mostrarDiagnostico = (resultado, paso) => {
  const eleccion = resultado.json?.choices?.[0];
  const mensaje = eleccion?.message;

  console.log(`\n  Diagnóstico del paso ${paso}:`);
  console.log("  finish_reason:", eleccion?.finish_reason);
  console.log("  Tiempo:", `${resultado.ms} ms`);
  console.log("  Tokens:", JSON.stringify(resultado.json?.usage || {}));

  if (mensaje) {
    console.log(
      "  Mensaje:",
      JSON.stringify(
        {
          role: mensaje.role,
          content: mensaje.content,
          refusal: mensaje.refusal,
          tool_calls: mensaje.tool_calls,
          reasoning: mensaje.reasoning ? mensaje.reasoning.slice(0, 500) : null,
        },
        null,
        2,
      ),
    );
  }
};

const probarModelo = async (modelo) => {
  console.log(`\n▶ ${modelo}`);

  const mensajes = [
    {
      role: "system",
      content:
        "Eres el asistente de negocios de una tienda de lencería. Responde en español. Cuando el usuario pregunte qué debe reponer y no indique un periodo, utiliza 30 días. Debes solicitar la herramienta inventario_reposicion con dias: 30. No inventes datos.",
    },
    {
      role: "user",
      content: "¿Qué debo reponer primero? Analiza los últimos 30 días.",
    },
  ];

  // Paso 1: comprobar si solicita la herramienta.
  const uno = await pedir({
    model: modelo,
    messages: mensajes,
    tools: [HERRAMIENTA],
    tool_choice: {
      type: "function",
      function: { name: "inventario_reposicion" },
    },
    max_tokens: MAX_TOKENS,
  });

  if (uno.estado !== 200) {
    return {
      ok: false,
      motivo: describirFallo(uno),
      limite: uno.estado === 429,
    };
  }

  const mensaje = uno.json?.choices?.[0]?.message;
  const llamada = mensaje?.tool_calls?.[0];

  if (!llamada || llamada.function?.name !== HERRAMIENTA.function.name) {
    mostrarDiagnostico(uno, 1);

    return {
      ok: false,
      motivo: "No generó la llamada a la herramienta.",
    };
  }

  console.log(`  ✅ Solicitó "${llamada.function.name}" (${uno.ms} ms)`);

  console.log("  Argumentos:", llamada.function.arguments);

  let argumentos;

  try {
    argumentos = JSON.parse(llamada.function.arguments);
  } catch {
    return {
      ok: false,
      motivo: "Los argumentos de la herramienta no son JSON válido.",
    };
  }

  if (argumentos.dias !== 30) {
    return {
      ok: false,
      motivo: `Solicitó un periodo incorrecto: ${argumentos.dias} días.`,
    };
  }

  // Paso 2: comprobar si redacta usando el resultado.
  const dos = await pedir({
    model: modelo,
    max_tokens: MAX_TOKENS,
    tools: [HERRAMIENTA],
    tool_choice: "none",
    messages: [
      ...mensajes,
      mensaje,
      {
        role: "tool",
        tool_call_id: llamada.id,
        content: JSON.stringify(RESULTADO_EJEMPLO),
      },
    ],
  });

  if (dos.estado !== 200) {
    return {
      ok: false,
      motivo: describirFallo(dos),
      limite: dos.estado === 429,
    };
  }

  const mensajeFinal = dos.json?.choices?.[0]?.message;
  const respuesta = mensajeFinal?.content?.trim() || "";

  if (respuesta.length < 20) {
    mostrarDiagnostico(dos, 2);

    return {
      ok: false,
      motivo: "La respuesta final llegó vacía o demasiado corta.",
    };
  }

  console.log(`  ✅ Respondió (${dos.ms} ms):\n`);
  console.log(
    respuesta
      .split("\n")
      .map((linea) => `     ${linea}`)
      .join("\n"),
  );

  console.log(
    "\n  Revisa: ¿está en español?, ¿usa los productos del ejemplo?, ¿respeta las cantidades y no inventa cifras?",
  );

  return { ok: true };
};

const mostrarCuota = async () => {
  try {
    const respuesta = await fetch(`${BASE}/key`, {
      headers: { Authorization: `Bearer ${LLAVE}` },
    });

    const { data } = await respuesta.json();

    const {
      usage,
      limit,
      limit_remaining: restante,
      is_free_tier: gratis,
      rate_limit: tasa,
    } = data || {};

    console.log(
      "\nCuota de la llave:",
      JSON.stringify({ usage, limit, restante, gratis, tasa }),
    );
  } catch {
    console.log("\n(No se pudo consultar la cuota con GET /key.)");
  }
};

(async () => {
  if (!LLAVE) {
    console.error("Falta OPENROUTER_API_KEY en el .env del backend.");
    process.exit(1);
  }

  const modelos = [
    PRINCIPAL,
    ...RESPALDOS.filter((modelo) => modelo !== PRINCIPAL),
  ];

  let funciono = false;

  for (const modelo of modelos) {
    try {
      const resultado = await probarModelo(modelo);

      if (resultado.ok) {
        funciono = true;

        if (!PROBAR_TODOS) break;
        continue;
      }

      console.log(`  ❌ ${resultado.motivo}`);

      if (resultado.limite) break;
    } catch (error) {
      console.log(`  ❌ Error inesperado: ${error.message}`);
    }
  }

  await mostrarCuota();

  console.log(
    funciono
      ? "\nListo: al menos un modelo pasó las pruebas."
      : "\nNingún modelo pasó todas las pruebas.",
  );

  process.exit(funciono ? 0 : 1);
})();
