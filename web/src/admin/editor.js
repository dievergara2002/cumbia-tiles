// =====================================================================
// Editor de fichas (línea de tiempo). En el PC con mouse y teclado, en el celular con los dedos.
//
//  Con los dedos: toque en vacío pone una ficha · toque en ficha la selecciona · arrastrar ficha la mueve
//  (de lado = cambia el momento, arriba/abajo = cambia el carril, nunca los dos a la vez; las flechas la mueven un paso)
//  · arrastrar en vacío avanza o retrocede · dos dedos = zoom · Grabar = tocar los 4 botones mientras suena
//
//  Con mouse y teclado:
//  Clic en vacío ............ pone una ficha (arrastra a la derecha = ficha larga)
//  Clic en ficha ............ la selecciona · arrastrar la mueve
//  Shift + clic ............. agrega a la selección
//  Clic derecho ............. borra la ficha
//  Supr / Retroceso ......... borra lo seleccionado
//  Espacio .................. reproducir / pausar
//  Clic en la regla ......... mueve el cabezal
//  Rueda .................... avanzar / retroceder · Ctrl + rueda = zoom
//  D F J K (grabando) ....... pone fichas mientras suena (mantener = ficha larga)
//  Ctrl+Z / Ctrl+Y .......... deshacer / rehacer
//  Ctrl+C / Ctrl+V .......... copiar / pegar en el cabezal (para repetir patrones)
//  Ctrl+A ................... seleccionar todo
// =====================================================================
import { sb, audioUrl } from '../supa.js';
import { KINDS, DIFFS, LANES, COL } from '../config.js';
import { $, esc, fmt, show, busy, unbusy, toast } from '../ui.js';
import { tempoFns, validate, emptyChart, sortNotes, cutChart } from '../chart.js';
import { loadBuffer, decode, Mixer, ctx } from '../audio.js';
import { analyzeBuffer, buildChart } from '../autochart.js';

const E = {
  song: null, kind: 'solo', diff: 1, chart: null, chartId: null, sel: new Set(),
  undo: [], redo: [], clip: [], ppb: 90, view: -1, snap: 0.25,
  buf: null, peaks: null, mixer: null, playing: false, head: 0, playFrom: 0, playStart: 0,
  cut: null, rec: false, held: {}, take: null, takeNotes: new Set(), multi: false, touch: null, an: null, saved: '[]', leave: false, drag: null, tic: true, lastTic: -1, dirty: true, back: null, local: false,
};
const cv = $('edCv'), c2 = cv.getContext('2d');
const RULER = 26, ROWH = 54;
const NW = matchMedia('(pointer: coarse)').matches ? 22 : 12; // ancho de la ficha: más gorda en el celular
const KEYS = { d: 0, f: 1, j: 2, k: 3 };
const FINGERS = matchMedia('(pointer: coarse)').matches; // celular o tablet
if (FINGERS) { $('edRepl').checked = true; E.ppb = 130; } // más acercado, para que cada paso se note con el dedo

export async function openEditor({ song, back }) {
  E.song = song; E.back = back; E.local = !song;
  show('editor');
  $('edLocal').classList.toggle('hide', !E.local);
  $('edCloud').classList.toggle('hide', E.local);
  $('edKind').innerHTML = Object.entries(KINDS).filter(([k]) => k === 'solo' || song?.stems?.[k] || E.local)
    .map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
  $('edTitle').textContent = song ? song.title : 'Editor local (sin servidor)';
  E.kind = $('edKind').value; E.diff = +$('edDiff').value;
  setRec(false); setMulti(false); setCut(song?.cut || null);
  resize();
  if (song) await loadAll(); else { E.chart = emptyChart(E.kind, E.diff); refresh(); E.saved = full(); }
  requestAnimationFrame(frame);
}

// ---------- carga ----------
async function loadAll() {
  stop();
  busy('Cargando editor…', 0.2);
  try {
    const path = E.kind === 'solo' ? E.song.mix_path : E.song.stems?.[E.kind];
    E.buf = await loadBuffer(() => audioUrl(path), null, path);
    E.peaks = peaks(E.buf); E.an = null;
    const { data, error } = await sb.from('charts').select('id, data, published')
      .eq('song_id', E.song.id).eq('kind', E.kind).eq('difficulty', E.diff).maybeSingle();
    if (error) throw error;
    E.chart = data?.data || emptyChart(E.kind, E.diff, await guessTempo());
    E.chartId = data?.id || null;
    // $('edState').textContent = data ? (data.published ? 'publicada' : 'borrador') : 'nueva';
    // Si nadie ha hecho fichas para esta dificultad, parte con las automáticas para corregirlas encima
    if (!data) await autoNotes();
    $('edState').textContent = data ? (data.published ? 'publicada' : 'borrador') : 'automáticas';
  } catch (e) {
    // Sin las fichas guardadas a la vista no se edita: así no se pisan por accidente
    unbusy(); toast('No se pudo cargar: ' + e.message); E.back(); return;
  }
  unbusy();
  E.undo = []; E.redo = []; E.sel.clear(); E.head = 0; E.view = -1;
  setCut(E.cut);
  refresh(); // ordena las fichas, por eso va antes de anotar lo guardado
  E.saved = full(); E.leave = false;
}

// Analiza el audio una sola vez por tema
async function analysis() {
  if (!E.an) {
    busy('Sacando el ritmo…', 0);
    E.an = await analyzeBuffer(E.buf, (f) => { $('busyB').style.width = Math.round(f * 100) + '%'; });
    unbusy();
  }
  return E.an;
}

// true = se puede salir. Con cambios sin guardar avisa la primera vez y deja pasar la segunda.
function canLeave() {
  if (!E.chart || full() === E.saved || E.leave) { E.leave = false; return true; }
  E.leave = true;
  toast('Tienes cambios sin guardar. Guárdalos, o repite para salir sin guardar.', 4500);
  return false;
}

async function guessTempo() {
  // Si otra ficha del tema ya tiene tempo, se reutiliza; si no, se detecta del audio
  const { data } = await sb.from('charts').select('data').eq('song_id', E.song.id).limit(1);
  if (data?.[0]?.data?.tempo) return data[0].data.tempo;
  const an = await analysis();
  return { bpm: Math.round(an.bpm * 100) / 100, beats: an.beatTimes.map((t) => Math.round(t * 1e4) / 1e4) };
}

function peaks(buf) {
  const ch = buf.getChannelData(0), per = Math.floor(buf.sampleRate / 200), n = Math.floor(ch.length / per), out = new Float32Array(n);
  for (let i = 0; i < n; i++) { let m = 0; for (let j = i * per, e = j + per; j < e; j += 4) { const v = Math.abs(ch[j]); if (v > m) m = v; } out[i] = m; }
  return out;
}

$('edKind').onchange = () => { if (E.song && !canLeave()) { $('edKind').value = E.kind; return; } E.kind = $('edKind').value; E.song ? loadAll() : refresh(); };
$('edDiff').onchange = () => { if (E.song && !canLeave()) { $('edDiff').value = E.diff; return; } E.diff = +$('edDiff').value; E.song ? loadAll() : refresh(); };
$('edSnap').onchange = () => { E.snap = +$('edSnap').value; };
$('edTic').onchange = () => { E.tic = $('edTic').checked; };
function setRec(on) {
  E.rec = on;
  $('edRec').classList.toggle('on', on); $('edRec').textContent = on ? (FINGERS ? 'Parar de grabar' : 'Grabando (D F J K)') : 'Grabar';
  $('edPads').classList.toggle('hide', !on);
  if (!on) endTake();
}
$('edRec').onclick = () => {
  setRec(!E.rec);
  if (FINGERS) { stop(); if (E.rec) play(); } else cv.focus();
};
$('edBack').onclick = () => { stop(); if (E.song && !canLeave()) return; setRec(false); E.back(); };

// ---------- historial ----------
const snapshot = () => JSON.stringify(E.chart.notes);
const full = () => JSON.stringify([E.chart.notes, E.chart.tempo]); // para saber si hay cambios sin guardar
function commit(before) { E.leave = false; E.undo.push(before); if (E.undo.length > 200) E.undo.shift(); E.redo = []; refresh(); }
function undo() { if (!E.undo.length) return; E.redo.push(snapshot()); E.chart.notes = JSON.parse(E.undo.pop()); E.sel.clear(); refresh(); }
function redo() { if (!E.redo.length) return; E.undo.push(snapshot()); E.chart.notes = JSON.parse(E.redo.pop()); E.sel.clear(); refresh(); }

function refresh() {
  sortNotes(E.chart.notes);
  const errs = validate(E.chart);
  $('edInfo').textContent = `${E.chart.notes.length} fichas · ${E.chart.tempo.bpm} BPM` + (errs.length ? ` · ${errs.length} problema(s): ${errs[0]}` : ' · sin problemas');
  $('edInfo').classList.toggle('bad', errs.length > 0);
  $('edBpm').value = E.chart.tempo.bpm; $('edOff').value = E.chart.tempo.offset || 0;
  $('edBpm').disabled = $('edOff').disabled = !!E.chart.tempo.beats;
  E.dirty = true;
}
$('edBpm').onchange = () => { const b = snapshot(); E.chart.tempo.bpm = +$('edBpm').value || 100; commit(b); };
$('edOff').onchange = () => { const b = snapshot(); E.chart.tempo.offset = +$('edOff').value || 0; commit(b); };

// ---------- geometría ----------
const T = () => tempoFns(E.chart.tempo);
const xOf = (b) => (b - E.view) * E.ppb;
const bOf = (x) => x / E.ppb + E.view;
const snapB = (b) => Math.round(b / E.snap) * E.snap;
const laneOf = (y) => Math.floor((y - RULER) / ROWH);

function resize() {
  const w = cv.parentElement.clientWidth, h = RULER + ROWH * LANES + 40;
  const d = window.devicePixelRatio || 1;
  cv.width = w * d; cv.height = h * d; cv.style.height = h + 'px';
  c2.setTransform(d, 0, 0, d, 0, 0); E.dirty = true;
}
addEventListener('resize', () => { if (!$('editor').classList.contains('hide')) resize(); });

function noteAt(x, y) {
  const l = laneOf(y);
  return E.chart.notes.find((n) => n.l === l && x >= xOf(n.b) - 6 && x <= xOf(n.b + n.d) + 10);
}

// ---------- mouse ----------
cv.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const r = cv.getBoundingClientRect(), n = noteAt(e.clientX - r.left, e.clientY - r.top);
  if (n) { const b = snapshot(); E.chart.notes.splice(E.chart.notes.indexOf(n), 1); E.sel.delete(n); commit(b); }
});
cv.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  cv.focus();
  const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  if (y < RULER) { E.head = Math.max(0, T().toSec(bOf(x))); if (E.playing) { stop(); play(); } E.dirty = true; return; }
  const l = laneOf(y); if (l < 0 || l >= LANES) return;
  const hit = noteAt(x, y), before = snapshot();
  if (hit) {
    if (e.shiftKey) { E.sel.has(hit) ? E.sel.delete(hit) : E.sel.add(hit); }
    else if (!E.sel.has(hit)) { E.sel.clear(); E.sel.add(hit); }
    E.drag = { kind: 'move', x0: x, l0: l, start: [...E.sel].map((n) => ({ n, b: n.b, l: n.l })), before };
  } else {
    const n = { b: Math.max(0, snapB(bOf(x))), l, d: 0 };
    E.chart.notes.push(n); E.sel.clear(); E.sel.add(n);
    E.drag = { kind: 'len', n, before };
  }
  E.dirty = true;
});
addEventListener('mousemove', (e) => {
  if (!E.drag) return;
  const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  if (E.drag.kind === 'len') {
    const d = snapB(bOf(x)) - E.drag.n.b;
    E.drag.n.d = d >= E.snap ? d : 0;
  } else {
    const db = snapB((x - E.drag.x0) / E.ppb), dl = laneOf(y) - E.drag.l0;
    for (const s of E.drag.start) { s.n.b = Math.max(0, s.b + db); s.n.l = Math.max(0, Math.min(LANES - 1, s.l + dl)); }
  }
  E.dirty = true;
});
addEventListener('mouseup', () => { if (E.drag) { const b = E.drag.before; E.drag = null; if (b !== snapshot()) commit(b); } });
cv.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (e.ctrlKey) { const r = cv.getBoundingClientRect(), bx = bOf(e.clientX - r.left); E.ppb = Math.max(20, Math.min(400, E.ppb * (e.deltaY < 0 ? 1.15 : 1 / 1.15))); E.view = bx - (e.clientX - r.left) / E.ppb; }
  else E.view = Math.max(-1, E.view + (e.deltaY + e.deltaX) / E.ppb * 0.6);
  E.dirty = true;
}, { passive: false });

// ---------- dedos ----------
const spot = (t) => { const r = cv.getBoundingClientRect(); return { x: t.clientX - r.left, y: t.clientY - r.top }; };
const spread = (ts) => Math.max(20, Math.abs(ts[0].clientX - ts[1].clientX));
// Mueve un grupo de fichas sin deformarlo: si una topa con el borde, se frenan todas
function moveSet(moves, db, dl) {
  db = Math.max(db, -Math.min(...moves.map((s) => s.b)));
  dl = Math.max(-Math.min(...moves.map((s) => s.l)), Math.min(LANES - 1 - Math.max(...moves.map((s) => s.l)), dl));
  for (const s of moves) { s.n.b = s.b + db; s.n.l = s.l + dl; }
}
// Con el dedo se busca la ficha más cercana, con más margen que con el mouse
function noteNear(x, y) {
  const l = laneOf(y), far = (n) => Math.max(0, xOf(n.b) - x, x - xOf(n.b + n.d));
  return E.chart.notes.filter((n) => n.l === l && far(n) <= 16).sort((a, b) => far(a) - far(b))[0];
}
cv.addEventListener('touchstart', (e) => {
  e.preventDefault(); // así el navegador no repite el toque como clic de mouse
  if (e.touches.length === 2) {
    if (E.touch?.moves) E.touch.moves.forEach((s) => { s.n.b = s.b; s.n.l = s.l; });
    const mid = (spot(e.touches[0]).x + spot(e.touches[1]).x) / 2;
    E.touch = { zoom: spread(e.touches), ppb: E.ppb, b: bOf(mid) }; E.dirty = true; return;
  }
  if (e.touches.length > 2) return;
  const { x, y } = spot(e.touches[0]);
  E.touch = { x, y, view: E.view, moved: false, ruler: y < RULER, hit: y < RULER ? null : noteNear(x, y), before: snapshot(), moves: null };
}, { passive: false });
cv.addEventListener('touchmove', (e) => {
  e.preventDefault();
  const t = E.touch; if (!t) return;
  if (t.zoom) {
    if (e.touches.length < 2) return;
    const mid = (spot(e.touches[0]).x + spot(e.touches[1]).x) / 2;
    E.ppb = Math.max(20, Math.min(400, t.ppb * spread(e.touches) / t.zoom)); E.view = Math.max(-1, t.b - mid / E.ppb);
    E.dirty = true; return;
  }
  const { x, y } = spot(e.touches[0]);
  if (!t.moved && Math.hypot(x - t.x, y - t.y) < 10) return;
  if (!t.moved && t.hit) {
    if (!E.sel.has(t.hit)) { if (!E.multi) E.sel.clear(); E.sel.add(t.hit); }
    t.moves = [...E.sel].map((n) => ({ n, b: n.b, l: n.l }));
    t.axis = Math.abs(x - t.x) >= Math.abs(y - t.y) ? 'x' : 'y'; // se decide al empezar y no cambia hasta soltar
    if (E.playing) stop(); // con el tema sonando la línea de tiempo se corre sola debajo del dedo
  }
  t.moved = true;
  if (t.ruler) { E.head = Math.max(0, T().toSec(bOf(x))); }
  else if (t.moves) {
    // const db = snapB((x - t.x) / E.ppb), dl = laneOf(y) - laneOf(t.y);
    // for (const s of t.moves) { s.n.b = Math.max(0, s.b + db); s.n.l = Math.max(0, Math.min(LANES - 1, s.l + dl)); }
    if (t.axis === 'x') moveSet(t.moves, snapB((x - t.x) / E.ppb), 0);
    else moveSet(t.moves, 0, Math.round((y - t.y) / ROWH));
  // } else if (!E.playing) E.view = (antes no se podía correr mientras sonaba)
  } else { if (E.playing) { stop(); t.view = E.view; t.x = x; } E.view = Math.max(-1, t.view - (x - t.x) / E.ppb); }
  E.dirty = true;
}, { passive: false });
cv.addEventListener('touchend', (e) => {
  e.preventDefault();
  const t = E.touch;
  if (e.touches.length) return;
  E.touch = null;
  if (!t || t.zoom) return;
  if (t.ruler) { E.head = Math.max(0, T().toSec(bOf(spot(e.changedTouches[0]).x))); if (E.playing) { E.playing = false; E.mixer.stop(); play(); } E.dirty = true; return; }
  if (t.moved) { if (t.moves && t.before !== snapshot()) commit(t.before); return; }
  if (t.hit) {
    if (E.multi) { E.sel.has(t.hit) ? E.sel.delete(t.hit) : E.sel.add(t.hit); }
    else { const was = E.sel.has(t.hit) && E.sel.size === 1; E.sel.clear(); if (!was) E.sel.add(t.hit); }
    E.dirty = true; return;
  }
  const l = laneOf(t.y); if (l < 0 || l >= LANES) return;
  const n = { b: Math.max(0, snapB(bOf(t.x))), l, d: 0 };
  E.chart.notes.push(n); if (!E.multi) E.sel.clear(); E.sel.add(n); commit(t.before);
}, { passive: false });
cv.addEventListener('touchcancel', () => { if (E.touch?.moves) E.touch.moves.forEach((s) => { s.n.b = s.b; s.n.l = s.l; }); E.touch = null; E.dirty = true; });

// ---------- botones para corregir ----------
function copySel() {
  const s = [...E.sel]; if (!s.length) return toast('Primero selecciona fichas');
  const b0 = Math.min(...s.map((n) => n.b)); E.clip = s.map((n) => ({ b: n.b - b0, l: n.l, d: n.d }));
  toast(`${s.length} fichas copiadas`);
}
function pasteSel() {
  if (!E.clip.length) return toast('Primero copia fichas');
  const before = snapshot(), at = snapB(T().toBeat(E.head));
  const added = E.clip.map((n) => ({ b: at + n.b, l: n.l, d: n.d }));
  E.chart.notes.push(...added); E.sel = new Set(added);
  const span = Math.max(...E.clip.map((n) => n.b + n.d)) + E.snap;
  E.head = T().toSec(at + span); commit(before);
}
function delSel() {
  if (!E.sel.size) return toast('Primero selecciona una ficha');
  const before = snapshot(); E.chart.notes = E.chart.notes.filter((n) => !E.sel.has(n)); E.sel.clear(); commit(before);
}
function growSel(dir) {
  if (!E.sel.size) return toast('Primero selecciona una ficha');
  const before = snapshot(); for (const n of E.sel) n.d = Math.max(0, n.d + dir * E.snap);
  if (before !== snapshot()) commit(before);
}
function nudge(db, dl) {
  if (!E.sel.size) return toast('Primero toca una ficha para elegirla');
  const before = snapshot(); moveSet([...E.sel].map((n) => ({ n, b: n.b, l: n.l })), db * E.snap, dl);
  if (before !== snapshot()) commit(before);
}
$('edLeft').onclick = () => nudge(-1, 0); $('edRight').onclick = () => nudge(1, 0);
$('edUp').onclick = () => nudge(0, -1); $('edDown').onclick = () => nudge(0, 1);
// Figuras musicales: cuánto se mantiene apretada la ficha, en pulsos (la negra es 1 pulso)
const FIGS = { 0: 'toque', 0.25: 'semicorchea', 0.5: 'corchea', 1: 'negra', 1.5: 'negra con punto', 2: 'blanca', 3: 'blanca con punto', 4: 'redonda' };
for (const b of document.querySelectorAll('#edFigs button')) {
  b.onclick = () => {
    if (!E.sel.size) return toast('Primero toca una ficha para elegirla');
    const before = snapshot(); for (const n of E.sel) n.d = +b.dataset.d;
    if (before !== snapshot()) commit(before);
  };
}
function zoom(f) { const w = cv.clientWidth / 2, b = bOf(w); E.ppb = Math.max(20, Math.min(400, E.ppb * f)); E.view = Math.max(-1, b - w / E.ppb); E.dirty = true; }
function setMulti(on) { E.multi = on; $('edMulti').classList.toggle('on', on); if (!on) { E.sel.clear(); E.dirty = true; } }
$('edDel').onclick = delSel; $('edUndo').onclick = undo; $('edRedo').onclick = redo;
$('edLong').onclick = () => growSel(1); $('edShort').onclick = () => growSel(-1);
$('edCopy').onclick = copySel; $('edPaste').onclick = pasteSel;
$('edMulti').onclick = () => setMulti(!E.multi);
$('edIn').onclick = () => zoom(1.4); $('edOut').onclick = () => zoom(1 / 1.4);

// ---------- grabar tocando ----------
// Toda la grabación se deshace de una vez. Con «Reemplazar» se borran las fichas viejas por donde va pasando.
function recDown(k, lane) {
  if (!E.rec || !E.playing || E.held[k]) return;
  const n = { b: Math.max(0, snapB(T().toBeat(playTime()))), l: lane, d: 0 };
  if (!E.take) { E.take = snapshot(); E.takeNotes.clear(); }
  if ([...E.takeNotes].some((m) => m.b === n.b && m.l === n.l)) return;
  E.held[k] = { n };
  E.chart.notes.push(n); E.takeNotes.add(n); E.dirty = true;
}
function recUp(k) {
  const h = E.held[k]; if (!h) return;
  delete E.held[k];
  const d = snapB(T().toBeat(playTime())) - h.n.b;
  h.n.d = d >= Math.max(1, E.snap * 2) ? d : 0;
  E.dirty = true;
}
function endTake() {
  for (const k of Object.keys(E.held)) recUp(k);
  if (E.take && E.take !== snapshot()) { E.sel.clear(); commit(E.take); }
  E.take = null; E.takeNotes.clear();
}
for (const b of document.querySelectorAll('#edPads button')) {
  const l = +b.dataset.lane;
  b.onpointerdown = (e) => { e.preventDefault(); b.setPointerCapture?.(e.pointerId); b.classList.add('on'); if (!E.playing) play(); recDown('p' + l, l); };
  b.onpointerup = b.onpointercancel = () => { b.classList.remove('on'); recUp('p' + l); };
  b.oncontextmenu = (e) => e.preventDefault();
}

// ---------- teclado ----------
cv.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (k === ' ') { e.preventDefault(); E.playing ? stop() : play(); return; }
  if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); redo(); return; }
  if ((e.ctrlKey || e.metaKey) && k === 'a') { e.preventDefault(); E.sel = new Set(E.chart.notes); E.dirty = true; return; }
  // copiar, pegar y borrar: el mismo código que usan los botones
  if ((e.ctrlKey || e.metaKey) && k === 'c') { copySel(); return; }
  if ((e.ctrlKey || e.metaKey) && k === 'v') { pasteSel(); return; }
  if (k === 'delete' || k === 'backspace') { if (E.sel.size) delSel(); return; }
  if (k in KEYS && !e.repeat) recDown(k, KEYS[k]);
});
cv.addEventListener('keyup', (e) => {
  recUp(e.key.toLowerCase());
});

// ---------- reproducción ----------
const playTime = () => (E.playing ? E.playFrom + (E.mixer.ac.currentTime - E.playStart) : E.head);
function play() {
  if (!E.buf) return toast('Carga un audio primero');
  ctx();
  // Al final vuelve al principio; y si corriste la línea de tiempo, parte desde lo que estás viendo
  if (E.head >= (E.cut?.b ?? E.buf.duration) - 0.1 && E.head <= (E.cut?.b ?? E.buf.duration) + 0.1) seek(E.cut?.a || 0);
  const hx = xOf(T().toBeat(E.head));
  if (hx < 0 || hx > cv.clientWidth) E.head = Math.max(0, Math.min(E.buf.duration - 0.2, T().toSec(bOf(0))));
  E.mixer = new Mixer(); E.mixer.add('ref', E.buf);
  const ac = E.mixer.ac, at = ac.currentTime + 0.05;
  const src = ac.createBufferSource(); src.buffer = E.buf; src.connect(E.mixer.tracks.ref.gain);
  src.start(at, Math.max(0, E.head)); E.mixer.tracks.ref.src = src;
  E.playFrom = E.head; E.playStart = at + (ac.outputLatency < 1 ? ac.outputLatency : 0); /* antes: || 0 */ E.playing = true; E.lastTic = E.head;
  $('edPlay').textContent = 'Pausa';
}
function stop() {
  if (!E.playing) return;
  endTake();
  E.head = playTime(); E.playing = false; E.mixer.stop();
  $('edPlay').textContent = 'Reproducir';
}
// Salta a un momento del tema. Si estaba sonando, sigue sonando desde ahí.
function seek(t) {
  if (!E.buf) return;
  const was = E.playing; stop();
  E.head = Math.max(0, Math.min(E.buf.duration - 0.2, t));
  E.view = Math.max(-1, T().toBeat(E.head) - cv.clientWidth / E.ppb * 0.2); E.dirty = true;
  if (was) play();
}
$('edStart').onclick = () => seek(E.cut?.a || 0);
$('edBack5').onclick = () => seek(playTime() - 5);
$('edFwd5').onclick = () => seek(playTime() + 5);
let seeking = null; // barra del tema: mientras se arrastra no suena; al soltar sigue
$('edSeek').oninput = () => { if (!seeking) { seeking = { was: E.playing }; stop(); } seek(+$('edSeek').value); };
$('edSeek').onchange = () => { const s = seeking; seeking = null; if (s?.was) play(); };

// ---------- acortar el tema ----------
// No toca el MP3 ni borra fichas: solo guarda qué pedazo se juega (songs.cut), para todas las dificultades.
function setCut(cut) {
  E.cut = cut; E.dirty = true;
  $('edCutInfo').textContent = cut ? `Se juega de ${fmt(cut.a)} a ${fmt(cut.b)} (dura ${fmt(cut.b - cut.a)})` : 'Se juega completa';
  $('edCutAll').disabled = !cut;
  const dur = E.buf?.duration || 1;
  for (const [id, v] of [['edRangeA', cut?.a || 0], ['edRangeB', cut?.b ?? dur]]) { $(id).max = dur; $(id).value = v; }
  cutLabels();
}
const cutLabels = () => { $('edTA').textContent = fmt(+$('edRangeA').value); $('edTB').textContent = fmt(+$('edRangeB').value); };
async function saveCut(cut, ok) {
  if (E.song) {
    const { error } = await sb.from('songs').update({ cut }).eq('id', E.song.id);
    if (error) return toast('No se pudo guardar el recorte: ' + error.message);
    E.song.cut = cut;
  }
  setCut(cut); toast(ok);
}
// Momento que se está viendo: la línea verde, o el centro de la pantalla si corriste la línea de tiempo
// (antes siempre usaba la línea verde, aunque no se viera, y por eso el final no se podía elegir)
function seenTime() {
  const x = xOf(T().toBeat(playTime())), w = cv.clientWidth;
  return x >= 0 && x <= w ? playTime() : T().toSec(bOf(w / 2));
}
function cutHere(side, t = seenTime()) {
  if (!E.buf) return toast('Carga un audio primero');
  // al pulso más cercano, para que el corte caiga con el ritmo
  const at = Math.max(0, Math.min(E.buf.duration, T().toSec(Math.round(T().toBeat(t)))));
  const cut = { a: 0, b: E.buf.duration, ...E.cut, [side]: Math.round(at * 1000) / 1000 };
  if (cut.b - cut.a < 10) {
    setCut(E.cut); // las barras vuelven a donde estaban
    return toast(side === 'a' ? `El inicio tiene que ir al menos 10 segundos antes del final (${fmt(cut.b)})` : `El final tiene que ir al menos 10 segundos después del inicio (${fmt(cut.a)})`, 4500);
  }
  stop(); saveCut(cut, `Listo, ahora dura ${fmt(cut.b - cut.a)}`);
}
for (const [id, side] of [['edRangeA', 'a'], ['edRangeB', 'b']]) {
  $(id).oninput = () => { stop(); cutLabels(); seek(+$(id).value); };
  $(id).onchange = () => cutHere(side, +$(id).value);
}
$('edCutA').onclick = () => cutHere('a');
$('edCutB').onclick = () => cutHere('b');
$('edCutAll').onclick = () => saveCut(null, 'La canción vuelve a ir completa');

$('edPlay').onclick = () => { E.playing ? stop() : play(); if (!FINGERS) cv.focus(); };

function tic(ac) {
  const o = ac.createOscillator(), g = ac.createGain();
  o.frequency.value = 1800; g.gain.setValueAtTime(0.25, ac.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 0.04);
  o.connect(g); g.connect(ac.destination); o.start(); o.stop(ac.currentTime + 0.05);
}

// ---------- dibujo ----------
function frame() {
  if ($('editor').classList.contains('hide')) return;
  if (E.playing) {
    const t = playTime(), tb = T().toBeat(t);
    if (E.tic) { const lb = T().toBeat(E.lastTic); if (E.chart.notes.some((n) => n.b > lb && n.b <= tb)) tic(E.mixer.ac); }
    if (E.rec && E.take && $('edRepl').checked) {
      const lb = T().toBeat(E.lastTic) - E.snap / 2, ub = tb - E.snap / 2;
      E.chart.notes = E.chart.notes.filter((n) => E.takeNotes.has(n) || n.b <= lb || n.b > ub);
    }
    E.lastTic = t;
    const w = cv.clientWidth / E.ppb;
    if (tb > E.view + w * 0.8 || tb < E.view) E.view = tb - w * 0.2;
    if (E.buf && t > E.buf.duration) stop();
    else if (E.cut && E.playFrom < E.cut.b && t >= E.cut.b) { stop(); E.head = E.cut.b; } // termina donde termina la partida
    E.dirty = true;
  }
  if (E.dirty) { draw(); E.dirty = false; }
  requestAnimationFrame(frame);
}

function draw() {
  const W = cv.clientWidth, H = RULER + ROWH * LANES + 40, tf = T();
  c2.fillStyle = COL.bg; c2.fillRect(0, 0, W, H);
  // forma de onda
  if (E.peaks) {
    c2.fillStyle = 'rgba(255,255,255,.08)';
    const mid = RULER + ROWH * LANES / 2, amp = ROWH * LANES / 2;
    for (let x = 0; x < W; x += 2) {
      const s = tf.toSec(bOf(x)), i = Math.floor(s * 200);
      if (i < 0 || i >= E.peaks.length) continue;
      const v = E.peaks[i] * amp; c2.fillRect(x, mid - v, 2, v * 2);
    }
  }
  // carriles
  for (let l = 0; l < LANES; l++) {
    c2.fillStyle = l % 2 ? 'rgba(255,255,255,.025)' : 'rgba(255,255,255,.05)';
    c2.fillRect(0, RULER + l * ROWH, W, ROWH);
  }
  // grilla
  const b0 = Math.floor(bOf(0) / E.snap) * E.snap, b1 = bOf(W);
  for (let b = b0; b <= b1; b += E.snap) {
    const x = xOf(b), isBeat = Math.abs(b - Math.round(b)) < 1e-6, isBar = isBeat && Math.round(b) % 4 === 0;
    c2.fillStyle = isBar ? 'rgba(255,229,0,.45)' : isBeat ? 'rgba(255,255,255,.22)' : 'rgba(255,255,255,.07)';
    c2.fillRect(Math.round(x), RULER, 1, ROWH * LANES);
    if (isBar && b >= 0) { c2.fillStyle = COL.yel; c2.font = '12px Rubik, sans-serif'; c2.fillText('compás ' + (Math.round(b) / 4 + 1), x + 3, 17); }
  }
  c2.fillStyle = 'rgba(255,255,255,.1)'; c2.fillRect(0, RULER - 1, W, 1);
  // mientras se arrastra: dónde estaba (contorno) y dónde va a quedar (línea y texto arriba, que el dedo no tapa)
  const mv = E.touch?.moves;
  if (mv) {
    for (const s of mv) { c2.strokeStyle = 'rgba(255,255,255,.5)'; c2.strokeRect(xOf(s.b) - NW / 2 + 1, RULER + s.l * ROWH + 6, NW, ROWH - 12); }
    const n = E.touch.hit, x = xOf(n.b);
    c2.fillStyle = 'rgba(255,229,0,.14)'; c2.fillRect(0, RULER + n.l * ROWH, W, ROWH);
    c2.fillStyle = COL.yel; c2.fillRect(x, RULER, 1, ROWH * LANES);
  }
  // fichas
  for (const n of E.chart.notes) {
    const x = xOf(n.b), x2 = xOf(n.b + n.d), y = RULER + n.l * ROWH;
    if (x2 < -20 || x > W + 20) continue;
    const sel = E.sel.has(n);
    if (n.d > 0) { c2.fillStyle = sel ? 'rgba(255,229,0,.45)' : 'rgba(255,46,154,.45)'; c2.fillRect(x, y + ROWH * 0.32, x2 - x, ROWH * 0.36); }
    c2.fillStyle = sel ? COL.yel : COL.pink;
    // c2.fillRect(x - 5, y + 6, 12, ROWH - 12);
    c2.fillRect(x - NW / 2 + 1, y + 6, NW, ROWH - 12);
  }
  for (let l = 0; l < LANES; l++) { c2.fillStyle = 'rgba(255,255,255,.5)'; c2.font = '12px Rubik, sans-serif'; c2.fillText(String(l + 1) + ' ' + 'DFJK'[l], 4, RULER + l * ROWH + 16); }
  if (mv) {
    const n = E.touch.hit, txt = `carril ${n.l + 1} · compás ${Math.floor(n.b / 4) + 1}, pulso ${+(n.b % 4 + 1).toFixed(2)}`;
    c2.font = '700 13px Rubik, sans-serif'; const w = c2.measureText(txt).width + 16, x = Math.max(0, Math.min(W - w, xOf(n.b) - w / 2));
    c2.fillStyle = COL.yel; c2.fillRect(x, 0, w, RULER - 2); c2.fillStyle = COL.bg; c2.fillText(txt, x + 8, 17);
  }
  // lo que queda fuera del recorte se ve oscuro
  if (E.cut) {
    const xa = xOf(tf.toBeat(E.cut.a)), xb = xOf(tf.toBeat(E.cut.b));
    c2.fillStyle = 'rgba(0,0,0,.6)';
    if (xa > 0) c2.fillRect(0, RULER, Math.min(W, xa), ROWH * LANES);
    if (xb < W) c2.fillRect(Math.max(0, xb), RULER, W, ROWH * LANES);
  }
  if (E.buf && !seeking) { $('edSeek').max = E.buf.duration; $('edSeek').value = playTime(); }
  $('edTime').textContent = E.buf ? `${fmt(playTime())} / ${fmt(E.buf.duration)}` : '';
  // cabezal
  const hx = xOf(tf.toBeat(playTime()));
  c2.fillStyle = COL.grn; c2.fillRect(hx, 0, 2, RULER + ROWH * LANES);
  c2.fillStyle = 'rgba(255,255,255,.6)'; c2.font = '12px Rubik, sans-serif';
  const one = E.sel.size === 1 ? [...E.sel][0] : null;
  c2.fillText(`${playTime().toFixed(2)} s · pulso ${tf.toBeat(playTime()).toFixed(2)}` + (one ? ` · elegida: ${FIGS[one.d] || one.d + ' pulsos'}` : ''), 6, H - 14);
}

// ---------- acciones ----------
async function autoNotes() {
  const an = await analysis();
  const auto = buildChart(an, E.diff, E.kind);
  if (!E.chart.notes.length || !E.chart.tempo.beats) E.chart.tempo = auto.tempo;
  // las fichas automáticas usan la grilla detectada; si la ficha tenía otro tempo, se convierten por tiempo
  const from = tempoFns(auto.tempo), to = T();
  E.chart.notes = auto.notes.map((n) => {
    const b = snapB(to.toBeat(from.toSec(n.b)));
    return { b, l: n.l, d: n.d ? Math.max(E.snap, snapB(to.toBeat(from.toSec(n.b + n.d))) - b) : 0 };
  });
  E.sel.clear();
}
$('edAuto').onclick = async () => {
  if (!E.buf) return toast('Carga un audio primero');
  stop();
  const before = snapshot();
  await autoNotes(); commit(before);
  toast('Fichas automáticas listas. Corrige lo que no calce.');
};

$('edCopyFrom').onchange = async () => {
  const d = +$('edCopyFrom').value; $('edCopyFrom').value = '';
  if (Number.isNaN(d) || !E.song) return;
  const { data } = await sb.from('charts').select('data').eq('song_id', E.song.id).eq('kind', E.kind).eq('difficulty', d).maybeSingle();
  if (!data) return toast('Esa dificultad no tiene fichas');
  const before = snapshot(); E.chart.notes = data.data.notes.map((n) => ({ ...n })); E.chart.tempo = data.data.tempo; commit(before);
  toast('Copiadas las fichas de ' + DIFFS[d]);
};

async function save(published) {
  const errs = validate(E.chart);
  if (errs.length && published) return toast('No se puede publicar: ' + errs[0]);
  E.chart.kind = E.kind; E.chart.difficulty = E.diff; delete E.chart.auto;
  const { data, error } = await sb.from('charts').upsert(
    { song_id: E.song.id, kind: E.kind, difficulty: E.diff, data: E.chart, published, updated_at: new Date().toISOString() },
    { onConflict: 'song_id,kind,difficulty' }).select('id').single();
  if (error) return toast(error.message);
  E.saved = full(); E.leave = false;
  E.chartId = data.id; $('edState').textContent = published ? 'publicada' : 'borrador';
  toast(published ? 'Publicada: tus amigos ya la ven' : 'Borrador guardado');
}
$('edSave').onclick = () => save(false);
$('edPublish').onclick = () => save(true);

$('edTest').onclick = async () => {
  if (!E.chart.notes.length) return toast('No hay fichas');
  stop();
  const { playLocal } = await import('../play.js');
  if (!cutChart(E.chart, E.cut).notes.length) return toast('No quedan fichas en el pedazo elegido');
  const song = { ...(E.song || { title: 'Prueba', local: { mix: E.buf } }), cut: E.cut };
  await playLocal({ song, chart: E.chart, chartId: null, diff: E.diff, two: false, me: null, once: true, onExit: () => { show('editor'); resize(); E.dirty = true; requestAnimationFrame(frame); } });
};

// modo local: abrir audio, importar y exportar JSON
$('edOpenAudio').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  E.buf = await decode(await f.arrayBuffer()); E.peaks = peaks(E.buf); E.an = null;
  if (!E.chart.notes.length) { const an = await analyzeBuffer(E.buf); E.chart.tempo = { bpm: Math.round(an.bpm * 100) / 100, beats: an.beatTimes.map((t) => Math.round(t * 1e4) / 1e4) }; }
  refresh();
};
$('edImport').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try { const before = snapshot(); E.chart = JSON.parse(await f.text()); E.undo.push(before); refresh(); } catch (err) { toast('Ese archivo no es una ficha válida'); }
};
$('edExport').onclick = () => {
  E.chart.kind = E.kind; E.chart.difficulty = E.diff;
  const blob = new Blob([JSON.stringify(E.chart)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${E.kind}_${E.diff}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
