// =====================================================================
// Pantallas: login, inicio, temas, salas online. El panel de
// administrador vive en admin/admin.js y el editor en admin/editor.js.
// =====================================================================
import './styles.css';
import { APP_VERSION, DIFFS, KINDS, INSTRUMENTS } from './config.js';
import { sb, configured, whoAmI, loginGoogle, enterWithName, lastName, logout, saveNickname, listSongs, getChart, audioUrl, activeVersion, ranking, listDuels } from './supa.js';
import { $, esc, fmt, show, busy, unbusy, toast, settings, saveSettings } from './ui.js';
import { loadBuffer, decode, ctx } from './audio.js';
import { analyzeBuffer, buildChart } from './autochart.js';
import { songLen } from './chart.js';
import { playLocal, playVersus, playDuo } from './play.js';
import { Room, newCode } from './net.js';
import { mergeDuels } from './duels.js';
import { goOnline, goOffline, people, setBusy, tell } from './online.js';

const S = { me: null, songs: [], sel: null, room: null, lobby: null };
$('ver').textContent = APP_VERSION;

// ---------- ¿hay versión nueva? ----------
async function checkVersion() {
  if (!configured || APP_VERSION.startsWith('dev')) return;
  try {
    const v = await activeVersion();
    if (v && v !== APP_VERSION) {
      $('update').classList.remove('hide');
      $('updateV').textContent = v;
    }
  } catch (e) { /* sin internet */ }
}
$('updateBtn').onclick = () => { location.href = new URL('../../', location.href).href; };
setInterval(checkVersion, 5 * 60e3);

// ---------- login ----------
$('gLogin').onclick = () => loginGoogle();
$('lName').value = lastName();
$('nameForm').onsubmit = async (e) => {
  e.preventDefault();
  const name = $('lName').value.trim();
  if (name.length < 2) return toast('Escribe un nombre de al menos 2 letras');
  busy('Entrando…', 0.4);
  try { await enterWithName(name); } catch (err) { unbusy(); return toast(err.message, 4000); }
  route();
};
/* Hasta v1.10.2, con contraseña:
async function enterName(create) {
  const name = $('lName').value.trim(), pass = $('lPass').value;
  if (name.length < 2) return toast('Escribe un nombre de al menos 2 letras');
  if (!passOk(pass)) { barney(); return toast(PASS_MSG, 5000); }
  busy(create ? 'Creando tu cuenta…' : 'Entrando…', 0.4);
  try {
    if (create) await cuentas('crear', { name, password: pass });
    await loginName(name, pass);
    $('lPass').value = '';
  } catch (e) { unbusy(); return toast(e.message, 4000); }
  route();
}
$('nameForm').onsubmit = (e) => { e.preventDefault(); enterName(false); };
$('nameNew').onclick = () => enterName(true);
*/

// Mientras espera que lo acepten, pregunta solo cada 8 segundos
let waitTimer = 0;
function waitForOk(r) {
  const no = r.status !== 'pending';
  $('waitT').textContent = no ? 'No tienes permiso para jugar' : 'Falta que te acepten';
  $('waitP').textContent = no ? `La cuenta «${r.name}» no está aceptada. Habla con el administrador.` : `Tu cuenta «${r.name}» quedó creada. El administrador tiene que aceptarla; apenas lo haga, el juego se abre solo.`;
  show('waiting');
  waitTimer = setTimeout(async () => {
    const me = document.hidden ? null : await whoAmI().catch(() => null);
    if ($('waiting').classList.contains('hide')) return;
    if (me?.role) route(); else waitForOk(me?.request || r);
  }, 8000);
}

/* Antes: código por correo
$('codeSend').onclick = async () => {
  const email = $('email').value;
  if (!email.includes('@')) return toast('Escribe tu correo');
  const { error } = await sendEmailCode(email);
  if (error) return toast('No se pudo enviar: ' + error.message);
  $('codeBox').classList.remove('hide');
  toast('Te llegó un código de 6 dígitos al correo');
};
$('codeOk').onclick = async () => {
  const { error } = await verifyEmailCode($('email').value, $('code').value);
  if (error) return toast('Código incorrecto o vencido');
  route();
};
*/
for (const b of document.querySelectorAll('[data-logout]')) b.onclick = async () => { await goOffline(); await logout(); route(); };
$('nickSave').onclick = async () => {
  const n = $('nick').value.trim();
  if (n.length < 2) return toast('El apodo necesita al menos 2 letras');
  try { await saveNickname(S.me.user.id, n); route(); } catch (e) { toast('No se pudo guardar el apodo'); }
};

async function route() {
  if (!configured) { show('noConfig'); return; }
  clearTimeout(waitTimer);
  // busy('Entrando…', 0.3);
  if ($('boot').classList.contains('hide')) busy('Entrando…', 0.3); // al abrir se ve la portada
  try { S.me = await whoAmI(); } catch (e) { S.me = null; }
  unbusy();
  if (!S.me) return show('login');
  if (S.me.gone) { await logout(); show('login'); return toast('Esta cuenta ya no está en este celular. Toca «Entrar» para pedirla de nuevo', 6000); }
  if (!S.me.role && S.me.request) return waitForOk(S.me.request);
  if (!S.me.role) { $('notInvited').textContent = S.me.email; return show('noMember'); }
  if (!S.me.nickname) return show('nickname');
  checkVersion();
  $('adminBtn').classList.toggle('hide', S.me.role !== 'admin');
  $('hello').textContent = S.me.nickname;
  await loadSongs();
  show('home');
  checkRequests();
  goOnline({ id: S.me.user.id, nick: S.me.nickname }, onlineHandlers).catch(() => {}); // sin internet: el resto igual funciona
  // vino desde el aviso «Alguien quiere jugar»
  if (S.me.role === 'admin' && new URLSearchParams(location.search).has('solicitudes')) {
    history.replaceState(null, '', location.pathname);
    openAdminPanel('members');
  }
}

// Cuántos esperan que los acepten, en el botón Administrar
async function checkRequests() {
  if (S.me?.role !== 'admin') return;
  const { count } = await sb.from('join_requests').select('*', { count: 'exact', head: true }).eq('status', 'pending');
  $('adminBtn').textContent = count ? `Administrar (${count} ${count > 1 ? 'quieren' : 'quiere'} entrar)` : 'Administrar';
}
setInterval(() => { if (!document.hidden && !$('home').classList.contains('hide')) checkRequests(); }, 60e3);
navigator.serviceWorker?.addEventListener('message', (e) => {
  if (e.data !== 'solicitudes' || S.me?.role !== 'admin') return;
  if ($('cv').classList.contains('hide')) openAdminPanel('members'); else toast('Alguien quiere entrar: míralo en Administrar > Invitados', 4000);
});

// ---------- temas ----------
async function loadSongs() {
  try { S.songs = await listSongs(); } catch (e) { S.songs = []; toast('No se pudieron cargar los temas'); }
  if (!S.songs.some((s) => s.id === S.sel)) S.sel = S.songs[0]?.id || null;
  renderSongs();
}
const hasChart = (s, kind, d) => s.charts?.some((c) => c.kind === kind && c.difficulty === d && (c.published || S.me?.role === 'admin'));

function renderSongs() {
  $('songs').innerHTML = S.songs.map((s) => {
    const marks = DIFFS.map((_, d) => (hasChart(s, 'solo', d) ? '●' : '○')).join('');
    return `<li><button class="song${s.id === S.sel ? ' on' : ''}" data-id="${s.id}"><strong>${esc(s.title)}</strong>
      <small>${esc(s.artist || '')}${s.duration ? ' · ' + fmt(songLen(s)) : ''} · fichas ${marks}${s.published ? '' : ' · borrador'}</small></button></li>`;
  }).join('') || '<li class="note">Todavía no hay temas. El administrador los sube desde su panel.</li>';
  for (const [i, el] of document.querySelectorAll('input[name=diff]').entries()) el.checked = i === settings.diff;
  for (const el of document.querySelectorAll('input[name=lives]')) el.checked = +el.value === settings.lives;
  $('n1').value = settings.n1; $('n2').value = settings.n2;
  $('off').value = settings.offsetMs; $('offv').textContent = settings.offsetMs + ' ms';
}
$('songs').onclick = (e) => { const b = e.target.closest('button[data-id]'); if (b) { S.sel = b.dataset.id; renderSongs(); } };
for (const el of document.querySelectorAll('input[name=diff]')) el.onchange = () => { settings.diff = +el.value; saveSettings(); };
for (const el of document.querySelectorAll('input[name=lives]')) el.onchange = () => { settings.lives = +el.value; saveSettings(); };
$('n1').oninput = (e) => { settings.n1 = e.target.value; saveSettings(); };
$('n2').oninput = (e) => { settings.n2 = e.target.value; saveSettings(); };
$('off').oninput = (e) => { settings.offsetMs = +e.target.value; $('offv').textContent = settings.offsetMs + ' ms'; saveSettings(); };

// Ficha del servidor; si no existe, se arma una automática desde el audio
export async function chartFor(song, kind, d) {
  const row = await getChart(song.id, kind, d).catch(() => null);
  if (row && (row.published || S.me?.role === 'admin')) return { chart: row.data, chartId: row.id };
  const path = kind === 'solo' ? song.mix_path : song.stems?.[kind];
  if (!path) throw new Error('Este tema no tiene ' + KINDS[kind]);
  busy('Sacando el ritmo…', 0.02, 'Este tema aún no tiene fichas hechas; armo unas automáticas.');
  const buf = await loadBuffer(() => audioUrl(path), null, path);
  const an = await analyzeBuffer(buf, (f) => { $('busyB').style.width = Math.round(f * 100) + '%'; });
  unbusy();
  return { chart: buildChart(an, d, kind), chartId: null };
}

const selSong = () => S.songs.find((s) => s.id === S.sel);
const NO_SONGS = 'Todavía no hay canciones para jugar. El administrador las sube en Administrar > Temas.';
async function startLocal(two) {
  // const song = selSong(); if (!song) return;
  const song = selSong(); if (!song) return toast(NO_SONGS, 4000);
  ctx();
  try {
    const { chart, chartId } = await chartFor(song, 'solo', settings.diff);
    await document.fonts?.load('40px Bungee').catch(() => {});
    await playLocal({ song, chart, chartId, diff: settings.diff, two, me: S.me, onExit: () => { setBusy(false); show('home'); renderSongs(); } });
    setBusy(true);
  } catch (e) { unbusy(); toast(e.message || 'Algo falló'); }
}
$('playSolo').onclick = () => startLocal(false);
$('playTwo').onclick = () => startLocal(true);
$('rankBtn').onclick = async () => {
  const song = selSong(); if (!song) return toast(NO_SONGS, 4000);
  const c = song.charts?.find((x) => x.kind === 'solo' && x.difficulty === settings.diff);
  $('rankT').textContent = `${song.title} · ${DIFFS[settings.diff]}`;
  if (!c) { $('rankList').innerHTML = '<p class="note">Esta dificultad todavía no tiene fichas oficiales, así que no hay ranking.</p>'; show('rank'); return; }
  const rows = await ranking(c.id).catch(() => []);
  $('rankList').innerHTML = rows.length
    ? '<ol class="rank">' + rows.map((r) => `<li class="${r.user_id === S.me.user.id ? 'me' : ''}"><span>${esc(r.nickname)}</span><b>${r.score}</b></li>`).join('') + '</ol>'
    : '<p class="note">Nadie ha jugado esta ficha todavía.</p>';
  show('rank');
};
// ---------- registros de dúos y versus ----------
let duels = [];
$('recordsBtn').onclick = async () => {
  busy('Cargando registros…', 0.5);
  try { duels = mergeDuels(await listDuels()); } catch (e) { unbusy(); return toast('No se pudieron cargar los registros'); }
  unbusy();
  $('recSongs').innerHTML = S.songs.map((s) => {
    const n = duels.filter((d) => d.songId === s.id).length;
    return `<li><button class="song" data-id="${s.id}"><strong>${esc(s.title)}</strong><small>${n ? n + (n > 1 ? ' partidas' : ' partida') : 'sin partidas todavía'}</small></button></li>`;
  }).join('') || '<li class="note">Todavía no hay temas.</li>';
  show('records');
};
$('recSongs').onclick = (e) => {
  const b = e.target.closest('button[data-id]'); if (!b) return;
  const song = S.songs.find((s) => s.id === b.dataset.id), rows = duels.filter((d) => d.songId === song.id);
  $('recT').textContent = song.title;
  $('recList').innerHTML = rows.map((d) => {
    const when = new Date(d.at).toLocaleString('es-CL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    const p = d.players.map((x, i) => `<div class="${i === d.win ? 'win' : ''}"><span>${esc(x.nick)}</span><b>${x.score}</b></div>`).join('');
    return `<li><strong>${d.win === null ? 'Empate' : 'Ganó ' + esc(d.players[d.win].nick)}</strong>${p}<small>${d.mode === 'duo' ? 'Dúo · ' + DIFFS[d.diff] + (d.win !== null && d.players[d.win].score < d.players[1 - d.win].score ? ' · el otro se quedó sin vidas' : '') : 'Versus, gana el que aguanta más'} · ${when}</small></li>`;
  }).join('') || '<li class="note">Nadie ha jugado este tema de a dos todavía.</li>';
  show('recordsSong');
};
$('recBack').onclick = () => show('records');

for (const b of document.querySelectorAll('[data-home]')) b.onclick = () => { show('home'); renderSongs(); };

// ---------- online ----------
// $('onlineBtn').onclick = () => show('online');
$('onlineBtn').onclick = () => { renderPeople(); show('online'); };

// Quién tiene el juego abierto, e invitaciones a un dúo
const INVITE_MS = 45e3;
let invite = null, inviteTimer = 0;
function renderPeople() {
  const list = people();
  $('onlineBtn').textContent = list.length ? `Online (${list.length})` : 'Online';
  $('people').innerHTML = list.map((p) => `<li class="arow"><strong>${esc(p.nick)}</strong>${p.busy ? '<small>jugando</small>' : `<button class="btn small" data-invite="${esc(p.id)}">Invitar a un dúo</button>`}</li>`).join('')
    || '<li class="note">Ahora no hay nadie más con el juego abierto.</li>';
}
$('people').onclick = async (e) => {
  const b = e.target.closest('[data-invite]'); if (!b) return;
  const who = people().find((p) => p.id === b.dataset.invite);
  if (!who) return toast('Ya no está online');
  const song = selSong(); if (!song) return toast(NO_SONGS, 4000);
  const code = newCode();
  await openRoom(code, true, 'duo');
  if (S.room?.code !== code) return; // no se pudo abrir la sala
  S.lobby.invited = who.id;
  tell('invite', { to: who.id, from: S.me.user.id, nick: S.me.nickname, code, title: song.title });
  toast(`Invitación enviada a ${who.nick}`);
};
function closeInvite() { invite = null; clearTimeout(inviteTimer); $('invite').classList.add('hide'); }
function answerInvite(ok) {
  const inv = invite; if (!inv) return;
  closeInvite();
  tell('answer', { to: inv.from, nick: S.me.nickname, ok });
  if (ok) openRoom(inv.code, false, null);
}
$('invYes').onclick = () => answerInvite(true);
$('invNo').onclick = () => answerInvite(false);
const onlineHandlers = {
  people: renderPeople,
  invite: (inv) => {
    // jugando, en otra sala, con otra invitación o en el editor: no se interrumpe
    if (invite || S.room || !$('cv').classList.contains('hide') || !$('results').classList.contains('hide') || !$('editor').classList.contains('hide')) return tell('answer', { to: inv.from, nick: S.me.nickname, ok: false, busy: true });
    invite = inv;
    $('invT').textContent = `¡${inv.nick} te invita a un dúo!`;
    $('invP').textContent = inv.title;
    $('invite').classList.remove('hide');
    navigator.vibrate?.(200);
    inviteTimer = setTimeout(() => answerInvite(false), INVITE_MS);
  },
  answer: (a) => { if (S.room && !a.ok) toast(a.busy ? `${a.nick} está ocupado ahora` : `${a.nick} no puede ahora`, 4000); },
  cancel: (c) => { if (invite?.from === c.from) { closeInvite(); toast('Se canceló la invitación'); } },
};
$('createVs').onclick = () => openRoom(newCode(), true, 'versus');
$('createDuo').onclick = () => openRoom(newCode(), true, 'duo');
$('joinBtn').onclick = () => {
  const code = $('joinCode').value.trim().toUpperCase();
  if (!/^[A-Z]{4}$/.test(code)) return toast('El código son 4 letras');
  openRoom(code, false, null);
};

async function openRoom(code, host, mode) {
  ctx();
  const room = new Room(code, { id: S.me.user.id, nick: S.me.nickname }, host);
  try { busy('Entrando a la sala…', 0.5); await room.join(); unbusy(); } catch (e) { unbusy(); return toast(e.message); }
  S.room = room; setBusy(true);
  S.lobby = { mode, songId: host ? S.sel : null, diff: settings.diff, lives: settings.lives, preparing: false, prepared: null };
  $('roomCode').textContent = code;
  if (!host) room.syncClock().catch(() => toast('Conexión inestable: puede haber desfase'));
  lobbyHandlers();
  if (host) { await room.setMeta({ inst: mode === 'duo' ? settings.inst : null }); sendSetup(); }
  renderLobby();
  show('lobby');
}

function sendSetup() { const L = S.lobby; S.room.send('setup', { mode: L.mode, songId: L.songId, diff: L.diff, lives: L.lives }); }

function lobbyHandlers() {
  const room = S.room;
  room.handlers = {};
  room.on('peers', (peers) => {
    if (room.isHost && peers.length > 1) sendSetup();
    if (!room.isHost && !peers.some((p) => p.host)) toast('El anfitrión salió de la sala');
    renderLobby();
  });
  room.on('setup', async (s) => {
    const L = S.lobby, changed = s.songId !== L.songId || s.diff !== L.diff || s.mode !== L.mode;
    Object.assign(L, s);
    if (changed) { L.prepared = null; await room.setMeta({ ready: false }); }
    renderLobby();
  });
  room.on('start', (s) => launch(s.at, s.match));
  room.on('bye', () => renderLobby());
}

// Con dos o más instrumentos separados cada uno toca el suyo; si no, los dos tocan el tema completo
const hasInst = (song) => INSTRUMENTS.filter((i) => song?.stems?.[i]).length > 1;

function renderLobby() {
  const room = S.room, L = S.lobby; if (!room) return;
  const peers = room.peers(), other = room.other();
  const song = S.songs.find((s) => s.id === L.songId);
  const inst = L.mode === 'duo' && hasInst(song);
  $('lobbyMode').textContent = L.mode === 'duo' ? (inst ? 'Dúo cooperativo' : 'Dúo: gana el que haga más puntos') + ` · ${L.lives > 1 ? L.lives + ' vidas' : '1 vida'}` : L.mode === 'versus' ? 'Versus de supervivencia' : 'Esperando al anfitrión…';
  $('lobbyPeers').innerHTML = peers.map((p) => `<li><strong>${esc(p.nick)}</strong>${p.host ? ' · anfitrión' : ''}${inst && p.inst ? ' · ' + KINDS[p.inst] : ''}<span class="${p.ready ? 'ok' : ''}">${p.ready ? 'listo' : 'preparando'}</span></li>`).join('');
  $('lobbySong').innerHTML = room.isHost
    ? `<select id="lobbySel">${S.songs.map((s) => `<option value="${s.id}"${s.id === L.songId ? ' selected' : ''}>${esc(s.title)}</option>`).join('')}</select>`
    : `<p>${song ? esc(song.title) : 'El anfitrión está eligiendo tema'}</p>`;
  $('lobbyDiffRow').classList.toggle('hide', L.mode !== 'duo');
  for (const el of document.querySelectorAll('input[name=ldiff]')) { el.checked = +el.value === L.diff; el.disabled = !room.isHost; }
  $('lobbyInstRow').classList.toggle('hide', !inst);
  const taken = other?.inst;
  $('lobbyInst').innerHTML = INSTRUMENTS.filter((i) => !song || song.stems?.[i]).map((i) =>
    `<button class="chip${room.meta.inst === i ? ' on' : ''}" data-inst="${i}" ${taken === i ? 'disabled' : ''}>${KINDS[i]}</button>`).join('');
  const lsel = $('lobbySel');
  if (lsel) lsel.onchange = async () => { L.songId = lsel.value; L.prepared = null; await room.setMeta({ ready: false }); sendSetup(); renderLobby(); };
  const me = peers.find((p) => p.id === S.me.user.id);
  const allReady = peers.length === 2 && peers.every((p) => p.ready);
  const instOk = !inst || (peers.length === 2 && peers.every((p) => p.inst) && peers[0].inst !== peers[1].inst);
  $('readyBtn').textContent = me?.ready ? 'Listo ✓' : 'Estoy listo';
  $('readyBtn').disabled = !song || L.preparing || (inst && !room.meta.inst);
  $('goBtn').classList.toggle('hide', !room.isHost);
  $('goBtn').disabled = !(allReady && instOk);
}
$('lobbyInst').onclick = async (e) => {
  const b = e.target.closest('[data-inst]'); if (!b) return;
  settings.inst = b.dataset.inst; saveSettings();
  S.lobby.prepared = null;
  await S.room.setMeta({ inst: b.dataset.inst, ready: false });
  renderLobby();
};
for (const el of document.querySelectorAll('input[name=ldiff]')) el.onchange = async () => {
  S.lobby.diff = +el.value; S.lobby.prepared = null; await S.room.setMeta({ ready: false }); sendSetup(); renderLobby();
};

// Prepara audio y fichas antes de marcar "listo", para que la partida parta al mismo tiempo
$('readyBtn').onclick = async () => {
  const room = S.room, L = S.lobby;
  if (room.meta.ready) { await room.setMeta({ ready: false }); return renderLobby(); }
  const song = S.songs.find((s) => s.id === L.songId); if (!song) return;
  L.preparing = true; renderLobby();
  try {
    if (L.mode === 'versus') {
      const charts = [];
      for (const d of [0, 1, 2]) charts.push((await chartFor(song, 'solo', d)).chart);
      await loadBuffer(() => audioUrl(song.mix_path), null, song.mix_path);
      L.prepared = { charts };
    } else if (!hasInst(song)) {
      L.prepared = await chartFor(song, 'solo', L.diff);
      await loadBuffer(() => audioUrl(song.mix_path), null, song.mix_path);
    } else {
      const { chart, chartId } = await chartFor(song, room.meta.inst, L.diff);
      for (const n of ['teclado', 'percusion', 'bajo', 'guiro', 'resto']) if (song.stems?.[n]) await loadBuffer(() => audioUrl(song.stems[n]), null, song.stems[n]);
      L.prepared = { chart, chartId };
    }
    if (!room.isHost) await room.syncClock();
    await room.setMeta({ ready: true });
  } catch (e) { toast(e.message || 'No se pudo preparar'); }
  unbusy(); L.preparing = false; renderLobby();
};

$('goBtn').onclick = () => {
  const at = S.room.hostNow() + 3500;
  const match = crypto.randomUUID();
  S.room.send('start', { at, match });
  launch(at, match);
};

async function launch(at, matchId) {
  const room = S.room, L = S.lobby;
  const song = S.songs.find((s) => s.id === L.songId);
  if (!L.prepared || !song) return toast('Faltó preparar el tema');
  await document.fonts?.load('40px Bungee').catch(() => {});
  const back = async () => { await room.setMeta({ ready: false }); L.prepared = null; lobbyHandlers(); renderLobby(); show('lobby'); };
  if (L.mode === 'versus') await playVersus({ room, song, charts: L.prepared.charts, startAt: at, me: S.me, matchId, onExit: back });
  else await playDuo({ room, song, myInst: hasInst(song) ? room.meta.inst : null, partnerInst: hasInst(song) ? room.other()?.inst : null, chart: L.prepared.chart, chartId: L.prepared.chartId, diff: L.diff, lives: L.lives, startAt: at, me: S.me, matchId, onExit: back });
}

// $('leaveRoom').onclick = async () => { await S.room?.leave(); S.room = null; show('online'); };
$('leaveRoom').onclick = async () => {
  if (S.lobby?.invited && !S.room?.other()) tell('cancel', { to: S.lobby.invited, from: S.me.user.id });
  await S.room?.leave(); S.room = null; setBusy(false); renderPeople(); show('online');
};

// ---------- administrador ----------
async function openAdminPanel(tab) {
  const { openAdmin } = await import('./admin/admin.js');
  openAdmin({ me: S.me, songs: S.songs, reload: loadSongs, back: () => { show('home'); renderSongs(); checkRequests(); } }, tab);
}
$('adminBtn').onclick = () => openAdminPanel();

// ---------- modo local (sin servidor, para probar en el PC) ----------
$('localFile').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  busy('Cargando…', 0.1, f.name);
  try {
    const buf = await decode(await f.arrayBuffer());
    const an = await analyzeBuffer(buf, (x) => { $('busyB').style.width = Math.round(x * 100) + '%'; });
    unbusy();
    const song = { id: 'local', title: f.name.replace(/\.[^.]+$/, ''), local: { mix: buf } };
    await playLocal({ song, chart: buildChart(an, settings.diff), chartId: null, diff: settings.diff, two: false, me: null, onExit: () => show('noConfig') });
  } catch (err) { unbusy(); toast('No pude abrir ese audio'); }
};
$('localEditor').onclick = async () => {
  const { openEditor } = await import('./admin/editor.js');
  openEditor({ song: null, back: () => show('noConfig') });
};

sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_IN' && !S.me) route(); });
route();
