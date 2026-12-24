// Cuentas solo con nombre (sin correo ni contraseña: la app manda una clave al azar que queda en el celular) y avisos al celular del administrador.
// Acciones: crear (cualquiera), llave (cualquiera), clave (solo admin).
// verify_jwt va apagado porque para crear una cuenta todavía no hay sesión; "clave" revisa aquí mismo que seas admin.
import { createClient } from "jsr:@supabase/supabase-js@2";
import * as webpush from "jsr:@negrel/webpush@0.5.0";

const DOMINIO = "jugador.cumbia-tiles.invalid"; // correo inventado: Supabase pide uno por dentro, pero no existe
const APP = "https://dievergara2002.github.io/cumbia-tiles/";
const MAX_ESPERANDO = 30, MAX_10_MIN = 10; // para que nadie llene la lista de cuentas falsas

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (data: unknown) => new Response(JSON.stringify(data), { headers: { ...cors, "Content-Type": "application/json" } });
const mal = (error: string) => json({ error });

const env = (vieja: string, nuevas: string) => {
  const v = Deno.env.get(vieja);
  if (v) return v;
  return Object.values(JSON.parse(Deno.env.get(nuevas) || "{}"))[0] as string;
};
const URL_ = Deno.env.get("SUPABASE_URL")!;
const db = createClient(URL_, env("SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEYS"), { auth: { persistSession: false, autoRefreshToken: false } });

// Las contraseñas llegan con el prefijo "ct-" (fullPass en web/src/supa.js), por eso 6 aquí son 3 para el jugador.
// Tiene que dar lo mismo que nameToEmail en web/src/supa.js
const slug = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// Las llaves de los avisos se crean solas la primera vez y quedan en una tabla que solo ve esta función
async function llaves() {
  const leer = async () => (await db.from("push_keys").select("keys").eq("id", 1).maybeSingle()).data?.keys;
  let k = await leer();
  if (!k) {
    const nuevas = await webpush.exportVapidKeys(await webpush.generateVapidKeys({ extractable: true }));
    await db.from("push_keys").upsert({ id: 1, keys: nuevas }, { onConflict: "id", ignoreDuplicates: true });
    k = await leer();
  }
  return await webpush.importVapidKeys(k);
}

async function avisar(title: string, body: string) {
  const { data: subs } = await db.from("push_subs").select("endpoint, sub");
  if (!subs?.length) return;
  const server = await webpush.ApplicationServer.new({ contactInformation: APP, vapidKeys: await llaves() });
  await Promise.all(subs.map(async (s) => {
    try {
      await server.subscribe(s.sub).pushTextMessage(JSON.stringify({ title, body, url: APP + "?solicitudes=1" }), { urgency: webpush.Urgency.High, ttl: 86400 });
    } catch (e) {
      const st = (e as { response?: Response }).response?.status;
      if (st === 404 || st === 410) await db.from("push_subs").delete().eq("endpoint", s.endpoint); // ese celular ya no recibe avisos
      else console.error("No salió el aviso", String(e));
    }
  }));
}

// `id` = código al azar del celular (desde v1.11.0). Sin él, viene de una versión anterior, con contraseña.
async function crear(name: string, password: string, id_: string) {
  name = name.trim().replace(/\s+/g, " ");
  const s = slug(name);
  if (name.length < 2 || name.length > 16 || s.length < 2) return mal("El nombre tiene que tener entre 2 y 16 letras o números");
  if (password.length < 6 || password.length > 72) return mal("La contraseña necesita al menos 6 caracteres");
  if (id_ && (!/^[0-9a-f]{8}$/.test(id_) || !/^ct-[0-9a-f]{64}$/.test(password))) return mal("No se pudo crear la cuenta. Prueba de nuevo");
  const hace10 = new Date(Date.now() - 600e3).toISOString();
  const [esperando, recientes] = await Promise.all([
    db.from("join_requests").select("*", { count: "exact", head: true }).eq("status", "pending"),
    db.from("join_requests").select("*", { count: "exact", head: true }).gte("created_at", hace10),
  ]);
  if (esperando.error || recientes.error) return mal("No se pudo crear la cuenta. Prueba de nuevo");
  if ((esperando.count ?? 0) >= MAX_ESPERANDO || (recientes.count ?? 0) >= MAX_10_MIN) return mal("Hay muchas solicitudes esperando. Prueba más tarde");
  // antes: const email = `${s}@${DOMINIO}`;
  const email = id_ ? `${s}.${id_}@${DOMINIO}` : `${s}@${DOMINIO}`;
  // Mismo nombre que un jugador aceptado: se deja pedir, y al aceptarlo la cuenta se pasa a este celular
  // (answer_request en schema.sql). El nombre de quien entra con Google, como el admin, no se puede pedir.
  const [perfiles, cuentas] = await Promise.all([db.from("profiles").select("id, nickname"), db.from("join_requests").select("user_id, email, status")]);
  if (perfiles.error || cuentas.error) return mal("No se pudo crear la cuenta. Prueba de nuevo");
  if (perfiles.data.some((p) => slug(p.nickname) === s && !cuentas.data.some((c) => c.user_id === p.id))) return mal("Ese nombre ya está ocupado. Elige otro");
  const otro = cuentas.data.some((c) => c.status === "accepted" && c.email.split("@")[0].split(".")[0] === s);
  const { data, error } = await db.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) return mal(error.code === "email_exists" ? "Ese nombre ya está ocupado. Elige otro, o entra si es tu cuenta" : "No se pudo crear la cuenta. Prueba de nuevo");
  const id = data.user.id;
  const r1 = await db.from("join_requests").insert({ user_id: id, name, email });
  const r2 = r1.error ? r1 : await db.from("profiles").insert({ id, nickname: name });
  if (r2.error) {
    await db.auth.admin.deleteUser(id);
    return mal("No se pudo crear la cuenta. Prueba de nuevo");
  }
  await avisar("Alguien quiere jugar", otro ? `${name} pide entrar desde otro celular. Toca para ver si es él.` : `${name} pide entrar a Cumbia Tiles. Toca para aceptar o rechazar.`).catch((e) => console.error("No salió el aviso", String(e)));
  return json({ ok: true });
}

// El admin le pone una contraseña nueva a un jugador que la olvidó (solo cuentas con nombre)
async function clave(req: Request, email: string, password: string) {
  const quien = createClient(URL_, env("SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEYS"), {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: req.headers.get("Authorization") || "" } },
  });
  const { data: admin } = await quien.rpc("is_admin");
  if (admin !== true) return mal("Solo el administrador puede cambiar contraseñas");
  if (password.length < 6 || password.length > 72) return mal("La contraseña necesita al menos 6 caracteres");
  const { data: r } = await db.from("join_requests").select("user_id").eq("email", email).maybeSingle();
  if (!r) return mal("Esa cuenta entra con Google, no tiene contraseña");
  const { error } = await db.auth.admin.updateUserById(r.user_id, { password });
  return error ? mal("No se pudo cambiar la contraseña") : json({ ok: true });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return mal("Solo POST");
  try {
    const b = await req.json();
    if (b.accion === "crear") return await crear(String(b.name ?? ""), String(b.password ?? ""), String(b.id ?? ""));
    if (b.accion === "clave") return await clave(req, String(b.email ?? ""), String(b.password ?? ""));
    if (b.accion === "llave") return json({ key: await webpush.exportApplicationServerKey(await llaves()) });
    return mal("Acción desconocida");
  } catch (e) {
    console.error(e);
    return mal("Algo falló. Prueba de nuevo");
  }
});
