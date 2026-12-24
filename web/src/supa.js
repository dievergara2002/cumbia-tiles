// Conexión con Supabase: login, datos y archivos de audio.
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

export const sb = createClient(SUPABASE_URL || 'https://falta-configurar.supabase.co', SUPABASE_ANON_KEY || 'falta', {
  auth: { persistSession: true, detectSessionInUrl: true, flowType: 'pkce' },
});

export const configured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

const here = () => location.origin + location.pathname;

export async function getSession() {
  const { data } = await sb.auth.getSession();
  return data.session;
}

export function loginGoogle() {
  return sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: here() } });
}

// Código de 6 dígitos por correo: funciona también dentro del APK y en el iPhone instalado
export function sendEmailCode(email) {
  return sb.auth.signInWithOtp({ email: email.trim().toLowerCase(), options: { shouldCreateUser: true } });
}
export function verifyEmailCode(email, token) {
  return sb.auth.verifyOtp({ email: email.trim().toLowerCase(), token: token.trim(), type: 'email' });
}

// Cuentas solo con nombre (desde v1.11.0, sin contraseña: pedido de Diego). La cuenta queda amarrada al celular con
// una clave larga al azar que nadie ve. Supabase pide un correo por dentro, así que se inventa uno a partir del
// nombre (`slug` tiene que dar lo mismo que en supabase/functions/cuentas/index.ts) más un código del celular.
const NAME_DOMAIN = '@jugador.cumbia-tiles.invalid';
export const isNameEmail = (email) => email.endsWith(NAME_DOMAIN);
const slug = (name) => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
// «juan.1a2b3c4d@...» → «juan»: sirve para saber si dos cuentas son del mismo nombre
export const emailSlug = (email) => email.split('@')[0].split('.')[0];
/* Hasta v1.10.2 (nombre y contraseña):
const nameToEmail = (name) => slug(name) + NAME_DOMAIN;
// Talla de Diego: la contraseña es de 3 caracteres o de 74, nada entremedio.
// Supabase exige entre 6 y 72, así que se manda con un prefijo, y la de 74 va resumida (SHA-256).
export const passOk = (p) => p.length === 3 || p.length === 74;
export const PASS_MSG = 'No. Si no son 3, tienen que ser 74 caracteres';
async function fullPass(p) {
  if (p.length === 3) return 'ct-' + p;
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(p));
  return 'ct-' + [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
*/
export async function cuentas(accion, datos = {}) {
  // if (datos.password) datos = { ...datos, password: await fullPass(datos.password) };
  const { data, error } = await sb.functions.invoke('cuentas', { body: { accion, ...datos } });
  if (error) throw new Error('No hay conexión con el servidor. Prueba de nuevo');
  if (data.error) throw new Error(data.error);
  return data;
}
/* Hasta v1.10.2:
export async function loginName(name, password) {
  const { error } = await sb.auth.signInWithPassword({ email: nameToEmail(name), password: await fullPass(password) });
  if (error) throw new Error(error.code === 'invalid_credentials' ? 'Nombre o contraseña incorrectos' : 'No se pudo entrar. Prueba de nuevo');
}
*/
// Cuentas de este celular: { last: nombre, list: { slug: { id, key } } }
const ACC = 'ct-cuentas';
const myAccounts = () => { try { return JSON.parse(localStorage.getItem(ACC)) || { list: {} }; } catch (e) { return { list: {} }; } };
export const lastName = () => myAccounts().last || '';
const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
// Entra con el nombre. Si este celular no tiene esa cuenta, la crea y queda esperando que el admin la acepte.
export async function enterWithName(name) {
  const all = myAccounts(), s = slug(name), old = all.list[s], acc = old || { id: hex(4), key: hex(32) };
  const password = 'ct-' + acc.key;
  const login = () => sb.auth.signInWithPassword({ email: `${s}.${acc.id}${NAME_DOMAIN}`, password });
  if (old) {
    const { error } = await login();
    if (error && error.code !== 'invalid_credentials') throw new Error('No se pudo entrar. Prueba de nuevo');
    if (!error) { localStorage.setItem(ACC, JSON.stringify({ ...all, last: name })); return; }
  }
  // se guarda antes de crearla: si se corta internet justo ahí, al reintentar es la misma cuenta
  localStorage.setItem(ACC, JSON.stringify({ last: name, list: { ...all.list, [s]: acc } }));
  await cuentas('crear', { name, password, id: acc.id });
  const { error } = await login();
  if (error) throw new Error('No se pudo entrar. Prueba de nuevo');
}

export const logout = () => sb.auth.signOut();

// Devuelve { user, role: 'admin' | 'player' | null, nickname }
export async function whoAmI() {
  const session = await getSession();
  if (!session) return null;
  const user = session.user;
  const email = (user.email || '').toLowerCase();
  const [{ data: m, error: e1 }, { data: p }] = await Promise.all([
    sb.from('members').select('role').eq('email', email).maybeSingle(),
    sb.from('profiles').select('nickname').eq('id', user.id).maybeSingle(),
  ]);
  // sin permiso todavía: ver si tiene una solicitud esperando (o rechazada)
  const { data: r, error: e2 } = m ? {} : await sb.from('join_requests').select('status, name').eq('user_id', user.id).maybeSingle();
  return { user, email, role: m?.role || null, nickname: p?.nickname || null, request: r || null,
    gone: !m && !r && !e1 && !e2 && isNameEmail(email) }; // la cuenta se pasó a otro celular
}

export async function saveNickname(id, nickname) {
  const { error } = await sb.from('profiles').upsert({ id, nickname: nickname.trim().slice(0, 16) });
  if (error) throw error;
}

export async function listSongs() {
  const { data, error } = await sb
    .from('songs')
    .select('id, slug, title, artist, bpm, duration, mix_path, stems, cut, published, charts(id, kind, difficulty, published)')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data;
}

export async function getChart(songId, kind, difficulty) {
  const { data, error } = await sb
    .from('charts').select('id, data, published')
    .eq('song_id', songId).eq('kind', kind).eq('difficulty', difficulty).maybeSingle();
  if (error) throw error;
  return data;
}

const urlCache = new Map();
export async function audioUrl(path) {
  const hit = urlCache.get(path);
  if (hit && hit.exp > Date.now()) return hit.url;
  const { data, error } = await sb.storage.from('audio').createSignedUrl(path, 3600);
  if (error) throw error;
  urlCache.set(path, { url: data.signedUrl, exp: Date.now() + 3300e3 });
  return data.signedUrl;
}

export async function saveScore(row) {
  const { error } = await sb.from('scores').insert(row);
  if (error) console.warn('No se guardó el puntaje', error);
}

// Registro de una partida online (cada uno guarda la suya)
export async function saveDuel(row) {
  if (!row.match_id || !row.foe_id) return;
  const { error } = await sb.from('duels').insert(row);
  if (error) console.warn('No se guardó el registro', error);
}

export async function listDuels() {
  const { data, error } = await sb.from('duels')
    .select('match_id, user_id, foe_id, song_id, mode, difficulty, score, foe_score, won, created_at, player:profiles!duels_user_id_fkey(nickname), foe:profiles!duels_foe_id_fkey(nickname)')
    .order('created_at', { ascending: false }).limit(1000);
  if (error) throw error;
  return data;
}

export async function ranking(chartId) {
  const { data, error } = await sb.from('ranking').select('nickname, score, max_combo, misses, user_id')
    .eq('chart_id', chartId).order('score', { ascending: false }).limit(20);
  if (error) throw error;
  return data;
}

export async function activeVersion() {
  const { data } = await sb.from('app_config').select('active_version').eq('id', 1).maybeSingle();
  return data?.active_version || null;
}
