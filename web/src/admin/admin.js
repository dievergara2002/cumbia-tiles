// =====================================================================
// Panel de administrador (solo aparece si tu correo tiene rol admin).
// Temas · Invitados · Versiones. El editor de fichas está en editor.js.
// =====================================================================
import { sb, audioUrl, cuentas, isNameEmail, emailSlug } from '../supa.js';
import { APP_VERSION, KINDS, DIFFS } from '../config.js';
import { $, esc, fmt, show, busy, unbusy, toast } from '../ui.js';
import { validate, songLen } from '../chart.js';

let ctx = null;

export function openAdmin(c, first = 'songs') {
  ctx = c;
  show('admin');
  tab(first);
}

for (const b of document.querySelectorAll('[data-atab]')) b.onclick = () => tab(b.dataset.atab);
$('adminBack').onclick = () => ctx.back();

function tab(name) {
  for (const b of document.querySelectorAll('[data-atab]')) b.classList.toggle('on', b.dataset.atab === name);
  for (const p of document.querySelectorAll('.apanel')) p.classList.toggle('hide', p.id !== 'a-' + name);
  ({ songs: renderSongs, members: renderMembers, versions: renderVersions })[name]();
}

// ---------- temas ----------
async function renderSongs() {
  await ctx.reload();
  $('aSongs').innerHTML = ctx.songs.map((s) => {
    const chips = ['solo', 'teclado', 'percusion', 'bajo', 'guiro'].map((k) => {
      const cs = s.charts?.filter((c) => c.kind === k) || [];
      if (!cs.length && k !== 'solo' && !s.stems?.[k]) return '';
      return `<span class="tag">${KINDS[k]} ${DIFFS.map((_, d) => { const c = cs.find((x) => x.difficulty === d); return c ? (c.published ? '●' : '◐') : '○'; }).join('')}</span>`;
    }).join(' ');
    return `<li class="arow"><div><strong>${esc(s.title)}</strong> <small>${esc(s.artist || '')} · ${s.duration ? fmt(songLen(s)) + (s.cut ? ' (recortada)' : '') : ''}</small><div>${chips}</div></div>
      <div class="acts"><button class="btn small" data-edit="${s.id}">Editar fichas</button>
      <button class="btn small ghost" data-short="${s.id}">Acortar</button>
      <button class="btn small ghost" data-name="${s.id}">Cambiar nombre</button>
      <button class="btn small ghost" data-pub="${s.id}">${s.published ? 'Ocultar' : 'Publicar'}</button>
      <button class="btn small ghost" data-del="${s.id}">Borrar</button></div></li>`;
  }).join('') || '<li class="note">Sin temas todavía.</li>';
  $('aSongs').querySelector('.note')?.classList.add('note');
}
$('aSongs').onclick = async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const song = ctx.songs.find((s) => s.id === (b.dataset.edit || b.dataset.short || b.dataset.name || b.dataset.pub || b.dataset.del));
  if (b.dataset.edit) {
    const { openEditor } = await import('./editor.js');
    openEditor({ song, back: () => { show('admin'); tab('songs'); } });
  }
  if (b.dataset.short) openCut(song);
  if (b.dataset.name) {
    const title = (prompt('Nombre de la canción', song.title) || '').trim();
    if (!title || title === song.title) return;
    // el slug no cambia: es el que une la canción con su audio y sus fichas
    const { error } = await sb.from('songs').update({ title }).eq('id', song.id);
    if (error) toast(error.message); else { toast('Nombre cambiado'); renderSongs(); }
  }
  if (b.dataset.pub) {
    const { error } = await sb.from('songs').update({ published: !song.published }).eq('id', song.id);
    if (error) toast(error.message); else renderSongs();
  }
  if (b.dataset.del) {
    if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = '¿Seguro? Toca otra vez'; return; }
    const paths = [song.mix_path, ...Object.values(song.stems || {})].filter(Boolean);
    await sb.storage.from('audio').remove(paths);
    const { error } = await sb.from('songs').delete().eq('id', song.id);
    if (error) toast(error.message); else renderSongs();
  }
};

// ---------- acortar ----------
// Lo mismo que «Acortar canción» del editor (songs.cut), pero sin cargar el audio completo ni las fichas: así
// también anda rápido con los enganchados de 13 minutos.
const C = { song: null, a: 0, b: 0, dur: 0, au: null, stopAt: 0 };
const MIN_CUT = 10; // segundos
function drawCut() {
  $('cutA').value = C.a; $('cutB').value = C.b;
  $('cutTA').textContent = fmt(C.a); $('cutTB').textContent = fmt(C.b);
  $('cutLen').innerHTML = `La partida va a durar <strong>${fmt(C.b - C.a)}</strong> de ${fmt(C.dur)}`;
}
// Mueve el inicio o el final; el otro no se mueve, y entre los dos quedan al menos MIN_CUT segundos
function moveCut(side, t) {
  if (side === 'a') C.a = Math.max(0, Math.min(C.b - MIN_CUT, t));
  else C.b = Math.min(C.dur, Math.max(C.a + MIN_CUT, t));
  drawCut();
}
async function openCut(song) {
  Object.assign(C, { song, dur: song.duration || 0, a: song.cut?.a || 0, b: song.cut?.b ?? song.duration ?? 0, au: new Audio(), stopAt: 0 });
  if (C.dur < MIN_CUT * 2) return toast('Esta canción es muy corta para acortarla');
  for (const id of ['cutA', 'cutB']) $(id).max = C.dur;
  $('cutTitle').textContent = song.title;
  drawCut(); $('cutBox').classList.remove('hide');
  const au = C.au;
  au.ontimeupdate = () => { if (C.stopAt && au.currentTime >= C.stopAt) hush(); };
  try { au.src = await audioUrl(song.mix_path); } catch (e) { /* sin audio igual se puede acortar */ }
}
function hush() { C.au?.pause(); C.stopAt = 0; for (const b of document.querySelectorAll('[data-hear]')) b.textContent = 'Escuchar'; }
function closeCut() { hush(); C.au.removeAttribute('src'); C.au = null; $('cutBox').classList.add('hide'); }
for (const [id, side] of [['cutA', 'a'], ['cutB', 'b']]) $(id).oninput = () => { hush(); moveCut(side, +$(id).value); };
$('cutBox').onclick = (e) => {
  const d = e.target.closest('button')?.dataset; if (!d) return;
  if (d.cut) { hush(); moveCut(d.cut, C[d.cut] + +d.by); }
  if (d.len !== undefined) { hush(); if (+d.len) moveCut('b', C.a + +d.len); else { C.a = 0; C.b = C.dur; drawCut(); } }
  if (d.hear) { // el inicio suena desde ahí; el final, los 6 segundos de antes y se corta donde se va a cortar
    const was = C.stopAt && e.target.textContent === 'Parar'; hush(); if (was) return;
    C.au.currentTime = d.hear === 'a' ? C.a : Math.max(C.a, C.b - 6);
    C.stopAt = d.hear === 'a' ? C.a + 8 : C.b; e.target.textContent = 'Parar';
    C.au.play().catch(() => { hush(); toast('No se pudo escuchar la canción'); });
  }
};
$('cutNo').onclick = closeCut;
$('cutSave').onclick = async () => {
  const all = C.a <= 0 && C.b >= C.dur, cut = all ? null : { a: Math.round(C.a * 1000) / 1000, b: Math.round(C.b * 1000) / 1000 };
  const { data, error } = await sb.from('songs').update({ cut }).eq('id', C.song.id).select('id');
  if (error || !data?.length) return toast('No se pudo guardar: ' + (error?.message || 'no tienes permiso'));
  closeCut(); toast(all ? 'La canción va completa' : `Listo, ahora dura ${fmt(cut.b - cut.a)}`); renderSongs();
};

const slugify = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
const audioDuration = (file) => new Promise((res) => {
  const a = new Audio(); a.preload = 'metadata';
  a.onloadedmetadata = () => { res(a.duration); URL.revokeObjectURL(a.src); };
  a.onerror = () => res(null);
  a.src = URL.createObjectURL(file);
});

// Sube la carpeta que genera el pipeline de Python (out/<tema>/) o un MP3 suelto
$('aUpload').onchange = $('aUploadOne').onchange = async (e) => {
  const files = [...e.target.files]; e.target.value = '';
  if (!files.length) return;
  const rel = (f) => (f.webkitRelativePath || f.name).split('/').slice(1).join('/') || f.name;
  const byName = new Map(files.map((f) => [rel(f), f]));
  let meta = {};
  const metaFile = byName.get('song.json');
  if (metaFile) meta = JSON.parse(await metaFile.text());
  const mix = byName.get('mix.mp3') || files.find((f) => /\.(mp3|m4a|wav|ogg)$/i.test(f.name));
  if (!mix) return toast('No encontré el audio (mix.mp3)');
  const title = meta.title || prompt('Nombre del tema', mix.name.replace(/\.[^.]+$/, '')) || mix.name;
  const slug = meta.slug || slugify(title);
  // carpeta nueva en cada subida: así los celulares no se quedan con un audio viejo guardado
  const base = `songs/${slug}/${Date.now().toString(36)}`;
  const prev = ctx.songs.find((s) => s.slug === slug);
  const up = async (path, file, i, n) => {
    busy('Subiendo…', i / n, path.split('/').pop());
    const { error } = await sb.storage.from('audio').upload(path, file, { upsert: true, contentType: file.type || 'audio/mpeg' });
    if (error) throw error;
    return path;
  };
  try {
    const stemFiles = [...byName.entries()].filter(([k]) => k.startsWith('stems/') && k.endsWith('.mp3'));
    const total = 1 + stemFiles.length;
    const mix_path = await up(`${base}/mix.mp3`, mix, 0, total);
    const stems = {};
    for (const [i, [k, f]] of stemFiles.entries()) stems[k.slice(6, -4)] = await up(`${base}/${k}`, f, i + 1, total);
    const duration = meta.duration || (await audioDuration(mix));
    const { data: song, error } = await sb.from('songs')
      .upsert({ slug, title, artist: meta.artist || null, bpm: meta.bpm || null, duration, mix_path, stems }, { onConflict: 'slug' })
      .select().single();
    if (error) throw error;
    if (prev) {
      const old = [prev.mix_path, ...Object.values(prev.stems || {})].filter((p) => p && !p.startsWith(base));
      if (old.length) await sb.storage.from('audio').remove(old);
    }
    const publish = $('aPublishNow').checked;
    let nCharts = 0;
    for (const [k, f] of byName) {
      const m = k.match(/^charts\/(solo|teclado|percusion|bajo|guiro)_([0-2])\.json$/);
      if (!m) continue;
      const data = JSON.parse(await f.text());
      const errs = validate(data);
      if (errs.length) { toast(`${k}: ${errs[0]}`); continue; }
      const { error: e2 } = await sb.from('charts').upsert({ song_id: song.id, kind: m[1], difficulty: +m[2], data, published: publish, updated_at: new Date().toISOString() }, { onConflict: 'song_id,kind,difficulty' });
      if (e2) throw e2;
      nCharts++;
    }
    unbusy();
    toast(`Subido: ${title} (${Object.keys(stems).length} instrumentos, ${nCharts} fichas)`);
    renderSongs();
  } catch (err) { unbusy(); toast('Error al subir: ' + (err.message || err)); }
};

// ---------- invitados ----------
async function renderMembers() {
  const [{ data, error }, { data: reqs, error: e2 }] = await Promise.all([
    sb.from('members').select('*').order('added_at'),
    sb.from('join_requests').select('*').order('created_at', { ascending: false }),
  ]);
  if (error || e2) return toast((error || e2).message);
  const nameOf = (email) => reqs.find((r) => r.email === email)?.name || email;
  // mismo nombre que un jugador aceptado: es él desde otro celular (o alguien que se hace pasar por él)
  const twin = (r) => reqs.some((o) => o.status === 'accepted' && o.user_id !== r.user_id && emailSlug(o.email) === emailSlug(r.email));
  $('aRequests').innerHTML = reqs.filter((r) => r.status !== 'accepted').sort((a, b) => (a.status > b.status) - (a.status < b.status)).map((r) => `<li class="arow"><div><strong>${esc(r.name)}</strong> <small>${r.status === 'pending' ? new Date(r.created_at).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' }) : 'rechazado'}</small>${twin(r) ? '<br><small>Ya hay un jugador con este nombre. Si lo aceptas, sus puntos pasan a este celular y la cuenta anterior se borra para siempre. Pregúntale antes si es él.</small>' : ''}</div>
    <div class="acts"><button class="btn small" data-ok="${r.user_id}">Aceptar</button>${r.status === 'pending' ? `<button class="btn small ghost" data-no="${r.user_id}">Rechazar</button>` : ''}</div></li>`).join('')
    || '<li class="note">Nadie está esperando.</li>';
  pushState();
  $('aMembers').innerHTML = data.map((m) => `<li class="arow"><div><strong>${esc(nameOf(m.email))}</strong> <small>${m.role === 'admin' ? 'administrador' : 'jugador'}</small></div>
    ${m.role === 'admin' ? '' : `<div class="acts"><button class="btn small ghost" data-rm="${esc(m.email)}">Quitar</button></div>`}</li>`).join('');
}
$('aAddMember').onclick = async () => {
  const email = $('aEmail').value.trim().toLowerCase();
  if (!email.includes('@')) return toast('Escribe un correo');
  const { error } = await sb.from('members').insert({ email, role: 'player' });
  if (error) return toast(error.message);
  $('aEmail').value = ''; renderMembers();
};
$('aMembers').onclick = async (e) => {
  /* Hasta v1.10.2, botón «Clave nueva»:
  const p = e.target.closest('[data-pass]');
  if (p) {
    const password = (prompt(`Contraseña nueva para este jugador (3 caracteres o 74). Después se la pasas tú.`) || '').trim();
    if (!password) return;
    if (!passOk(password)) { (await import('../play.js')).barney(); return toast(PASS_MSG, 5000); }
    try { await cuentas('clave', { email: p.dataset.pass, password }); toast('Contraseña cambiada'); } catch (err) { toast(err.message, 4000); }
    return;
  }
  */
  const b = e.target.closest('[data-rm]'); if (!b) return;
  if (isNameEmail(b.dataset.rm)) {
    // cuenta con nombre: queda como rechazada, por si después la quieres aceptar de nuevo
    const { data: r } = await sb.from('join_requests').select('user_id').eq('email', b.dataset.rm).maybeSingle();
    if (r) return answer(r.user_id, false);
  }
  const { error } = await sb.from('members').delete().eq('email', b.dataset.rm);
  if (error) toast(error.message); else renderMembers();
};

// ---------- solicitudes para entrar ----------
async function answer(user, ok) {
  const { error } = await sb.rpc('answer_request', { p_user: user, p_ok: ok });
  if (error) return toast(error.message);
  toast(ok ? 'Listo, ya puede jugar' : 'Listo, no puede entrar');
  renderMembers();
}
$('aRequests').onclick = (e) => {
  const b = e.target.closest('button'); if (!b) return;
  b.disabled = true;
  answer(b.dataset.ok || b.dataset.no, Boolean(b.dataset.ok));
};

// Aviso en el celular cuando alguien crea su cuenta
const canPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const swReg = () => navigator.serviceWorker.register('../../sw.js');
async function pushState() {
  if (!canPush) return $('aPush').classList.add('hide');
  const sub = Notification.permission === 'granted' ? await (await swReg().catch(() => null))?.pushManager.getSubscription() : null;
  $('aPush').textContent = sub ? 'Avisos activados ✓' : 'Avisarme en este celular';
}
$('aPush').onclick = async () => {
  if (await Notification.requestPermission() !== 'granted') return toast('El celular tiene bloqueados los avisos: actívalos para Chrome en Ajustes > Notificaciones', 5000);
  try {
    const { key } = await cuentas('llave');
    const reg = await swReg();
    await navigator.serviceWorker.ready;
    const raw = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
    const { error } = await sb.from('push_subs').upsert({ endpoint: sub.endpoint, sub: sub.toJSON() });
    if (error) throw error;
    toast('Listo: te va a llegar un aviso cuando alguien quiera entrar', 4000);
  } catch (e) { toast('No se pudieron activar los avisos: ' + (e.message || e), 5000); }
  pushState();
};

// ---------- versiones ----------
async function renderVersions() {
  const [{ data: vs, error }, { data: cfg }] = await Promise.all([
    sb.from('app_versions').select('*').order('created_at', { ascending: false }),
    sb.from('app_config').select('active_version').eq('id', 1).maybeSingle(),
  ]);
  if (error) return toast(error.message);
  const active = cfg?.active_version;
  $('aRunning').textContent = APP_VERSION;
  $('aVersions').innerHTML = vs.map((v) => `<li class="arow"><div><strong>${esc(v.version)}</strong>${v.version === active ? ' <span class="tag on">activa para todos</span>' : ''}
      <small>${new Date(v.created_at).toLocaleString('es-CL')}${v.notes ? ' · ' + esc(v.notes) : ''}</small></div>
      <div class="acts">${v.version === active ? '' : `<button class="btn small" data-act="${esc(v.version)}">${active && v.created_at < (vs.find((x) => x.version === active)?.created_at || '') ? 'Volver a esta' : 'Activar para todos'}</button>`}
      <a class="btn small ghost" href="../${encodeURIComponent(v.version)}/">Probar solo yo</a></div></li>`).join('')
    || '<li class="note">Todavía no hay versiones. Se crean solas al publicar desde GitHub.</li>';
}
$('aVersions').onclick = async (e) => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const { error } = await sb.from('app_config').update({ active_version: b.dataset.act, updated_at: new Date().toISOString() }).eq('id', 1);
  if (error) return toast(error.message);
  toast('Listo: todos pasan a ' + b.dataset.act + ' al abrir la app');
  renderVersions();
};
