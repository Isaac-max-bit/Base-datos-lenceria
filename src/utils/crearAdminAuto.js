const bcrypt = require("bcryptjs");
const { obtenerSupabaseAdmin } = require("../../config/supabaseAdmin");

// ============================================================
// ADMINISTRADOR INICIAL
// Ya no existe una contraseña fija en el código. Para crear el admin al
// arrancar, define en el .env:
//   ADMIN_EMAIL=tu-correo@dominio.com
//   ADMIN_PASSWORD=una-contraseña-larga-y-unica
// Si no están definidas, no se crea nada.
// ============================================================

async function asegurarAdmin() {
  const adminEmail = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD || "";

  if (!adminEmail || !adminPassword) return;

  const supabase = obtenerSupabaseAdmin();
  if (!supabase) return;

  try {
    const { data: rol } = await supabase
      .from("Rol")
      .select("id_rol")
      .ilike("nombre", "admin")
      .maybeSingle();

    if (!rol) return;

    const { data: existe } = await supabase
      .from("Usuario")
      .select("id_usuario")
      .eq("email", adminEmail)
      .maybeSingle();

    if (existe) return;

    const hash = await bcrypt.hash(adminPassword, 10);

    await supabase.from("Usuario").insert([
      {
        nombre: "Administrador",
        email: adminEmail,
        password_hash: hash,
        id_rol: rol.id_rol,
      },
    ]);

    console.log("Administrador inicial creado desde ADMIN_EMAIL.");
  } catch (error) {
    console.error("Error al crear admin automatico:", error.message);
  }
}

module.exports = asegurarAdmin;