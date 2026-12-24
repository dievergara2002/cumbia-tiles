// =====================================================================
// Partidas: solo / batalla en un celular / versus online / dúo online.
// Une el motor (engine.js), el audio (audio.js) y la sala (net.js).
// =====================================================================
import { Game } from './engine.js';
import { Mixer, loadBuffer, cutBuffer, ctx } from './audio.js';
import { toPlayNotes, tempoFns, lookFor, cutChart } from './chart.js';
import { audioUrl, saveScore, ranking } from './supa.js';
import { HIT_Y, VERSUS, COL, REACTIONS, KINDS, DIFFS } from './config.js';
import { $, esc, busy, unbusy, settings } from './ui.js';

const cv = () => $('cv');

// ---------- carga de audio ----------
async function loadTracks(song, names, fadeOut) {
  const out = {};
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    if (song.local && song.local[name]) { out[name] = song.local[name]; continue; }
    const path = name === 'mix' ? song.mix_path : song.stems?.[name];
    if (!path) continue;
    busy('Bajando el tema…', i / names.length, `${KINDS[name] || 'Mezcla'} (${i + 1} de ${names.length})`);
    out[name] = await loadBuffer(() => audioUrl(path), (f) => { $('busyB').style.width = Math.round(((i + f) / names.length) * 100) + '%'; }, path);
  }
  unbusy();
  for (const n of Object.keys(out)) out[n] = cutBuffer(out[n], song.cut, fadeOut);
  return out;
}

function beatsOf(chart, duration, loops = 1) {
  const { toSec, toBeat } = tempoFns(chart.tempo);
  const last = Math.ceil(toBeat(duration)), one = [];
  for (let b = 0; b <= last; b++) one.push(toSec(b));
  const all = [];
  for (let k = 0; k < loops; k++) for (const t of one) all.push(t + k * duration);
  return all;
}

const lastEnd = (notes) => notes.reduce((m, n) => Math.max(m, n.t + n.dur), 0);

// ---------- pantalla de juego ----------
function enterGame({ pausable, reactions }) {
  for (const el of document.querySelectorAll('.screen')) el.classList.add('hide');
  cv().classList.remove('hide');
  $('pause').classList.toggle('hide', !pausable);
  $('reacts').classList.toggle('hide', !reactions);
}
function leaveGame() {
  cv().classList.add('hide');
  $('pause').classList.add('hide');
  $('reacts').classList.add('hide');
  $('pmenu').classList.add('hide');
}

function results(html, actions) {
  leaveGame();
  $('resBody').innerHTML = html;
  $('resActs').innerHTML = actions.map((a, i) => `<button class="btn${i ? ' ghost' : ''}" data-i="${i}">${esc(a.label)}</button>`).join('');
  $('resActs').onclick = (e) => { const b = e.target.closest('button'); if (b) { $('results').classList.add('hide'); actions[+b.dataset.i].go(); } };
  $('results').classList.remove('hide');
}

const starHTML = (n) => '<div class="stars"><b>' + '★'.repeat(n) + '</b>' + '★'.repeat(3 - n) + '</div>';
const statHTML = (p) => `<div class="stats"><div><b>${p.cnt.p}</b><span>perfectos</span></div><div><b>${p.cnt.g}</b><span>bien</span></div><div><b>${p.cnt.ok}</b><span>ok</span></div><div><b>${p.maxCombo}</b><span>combo</span></div></div>`;

async function rankingHTML(chartId, myId) {
  try {
    const rows = await ranking(chartId);
    if (!rows.length) return '';
    return '<ol class="rank">' + rows.slice(0, 8).map((r) => `<li class="${r.user_id === myId ? 'me' : ''}"><span>${esc(r.nickname)}</span><b>${r.score}</b></li>`).join('') + '</ol>';
  } catch (e) { return ''; }
}

// =====================================================================
// SOLO o BATALLA EN UN CELULAR
// =====================================================================
export async function playLocal({ song, chart: full, chartId, diff, two, me, onExit }) {
  const chart = cutChart(full, song.cut);
  const tracks = await loadTracks(song, ['mix'], 1.2);
  const mixer = new Mixer(); mixer.offsetMs = settings.offsetMs;
  mixer.add('mix', tracks.mix);
  const notes = toPlayNotes(chart), look = lookFor(notes, diff);
  const endT = Math.max(lastEnd(notes) + 0.7, Math.min(lastEnd(notes) + 2.2, tracks.mix.duration + 0.2));
  const players = two
    ? [{ name: settings.n2 || 'Arriba', color: COL.pink, rot: true }, { name: settings.n1 || 'Abajo', color: COL.grn }]
    : [{ name: '', color: COL.pink }];

  const game = new Game(cv(), {
    // look: LOOK[diff], minGap: MIN_GAP[diff]
    players, notes, look, lives: settings.lives, endT,
    beats: beatsOf(chart, tracks.mix.duration), clock: () => mixer.songTime(),
    onEvent: (e) => { if (e.type === 'dead' && game.players.every((p) => !p.alive)) mixer.stop(0.6); },
    onEnd: async (g) => {
      mixer.stop(0.8);
      const again = { label: two ? 'Revancha' : 'Otra vez', go: () => playLocal({ song, chart: full, chartId, diff, two, me, onExit }) };
      const back = { label: 'Menú', go: onExit };
      if (!two) {
        const p = g.players[0], st = Game.stars(p), full = p.alive && p.cnt.m === 0;
        if (chartId && me) await saveScore({ chart_id: chartId, mode: 'solo', score: p.score, max_combo: p.maxCombo, misses: p.cnt.m });
        const rank = chartId ? await rankingHTML(chartId, me?.user.id) : '';
        results(`<h2>${p.alive ? (full ? '¡FULL COMBO!' : '¡TERMINASTE!') : '¡TE CAÍSTE!'}</h2>${starHTML(st)}<div class="score">${p.score}</div>
          <p class="note">${esc(song.title)} · ${DIFFS[diff]}</p>${statHTML(p)}${rank}`, [again, back]);
      } else {
        const [top, bot] = g.players;
        const sc = (p) => p.score + (p.alive ? 1e-3 : 0);
        const win = sc(top) === sc(bot) ? null : sc(top) > sc(bot) ? top : bot;
        const card = (p) => `<div class="${p === win ? 'win' : ''}"><strong style="color:${p.color}">${esc(p.name)}</strong>${starHTML(Game.stars(p))}<div class="score">${p.score}</div><p>${p.cnt.m} errores · combo ${p.maxCombo}</p></div>`;
        results(`<h2>${win ? '¡GANÓ ' + esc(win.name.toUpperCase()) + '!' : '¡EMPATE!'}</h2><div class="vs">${card(bot)}${card(top)}</div>`, [again, back]);
      }
    },
  });

  // pausa
  $('pause').onclick = () => { game.paused = true; mixer.pause(); $('pmenu').classList.remove('hide'); };
  $('resume').onclick = () => { $('pmenu').classList.add('hide'); mixer.resume().then(() => { game.paused = false; }); };
  $('restart').onclick = () => { $('pmenu').classList.add('hide'); game.stop(); mixer.stop(); playLocal({ song, chart: full, chartId, diff, two, me, onExit }); };
  $('quit').onclick = () => { $('pmenu').classList.add('hide'); game.stop(); mixer.stop(); leaveGame(); onExit(); };
  document.onvisibilitychange = () => { if (document.hidden && game.on && !game.paused) $('pause').onclick(); };

  if (location.search.includes('debug')) window.__game = game; // para pruebas automáticas
  enterGame({ pausable: true, reactions: false });
  mixer.start(mixer.ac.currentTime + look + 0.8);
  game.start();
}

// =====================================================================
// VERSUS ONLINE (supervivencia)
// El tema se repite. Vuelta 1 = Tranqui, 2 = Movida, 3+ = Ultra villera.
// La velocidad sube cada VERSUS.rampEvery segundos. Pierde el primero que
// llega a VERSUS.maxErrors errores.
// =====================================================================
export async function playVersus({ room, song, charts: fulls, startAt, me, onExit }) {
  const charts = fulls.map((c) => cutChart(c, song.cut));
  const tracks = await loadTracks(song, ['mix']);
  const D = tracks.mix.duration;
  const mixer = new Mixer(); mixer.offsetMs = settings.offsetMs;
  mixer.add('mix', tracks.mix);
  const loopNotes = (k) => toPlayNotes(charts[Math.min(k, charts.length - 1)], k * D);
  let loaded = 2;
  const foe = { nick: room.other()?.nick || 'Rival', score: 0, errors: 0, alive: true };
  const bubbles = [];
  let over = false, outcome = null;

  const speedAt = (t) => Math.min(VERSUS.maxSpeed, 1 + VERSUS.speedStep * Math.floor(Math.max(0, t) / VERSUS.rampEvery));
  const game = new Game(cv(), {
    players: [{ name: me.nickname, color: COL.grn }],
    // notes: [...loopNotes(0), ...loopNotes(1)], look: LOOK[1], minGap: MIN_GAP[2]
    notes: loopNotes(0), look: HIT_Y / VERSUS.startSpeed, lives: VERSUS.maxErrors, endT: Infinity,
    beats: beatsOf(charts[0], D, 30), clock: () => mixer.songTime(), speedAt,
    onEvent: (e) => {
      if (e.type === 'dead' && !over) { over = true; outcome = 'lose'; room.send('dead'); setTimeout(() => game.finish(), 1200); }
    },
    overlay: (c, W, H, now) => {
      if (now > (loaded - 1) * D - 4) { game.addNotes(loopNotes(loaded)); loaded++; }
      c.fillStyle = 'rgba(22,8,34,.75)'; c.fillRect(W - 150, 70, 140, 52);
      c.textAlign = 'right'; c.textBaseline = 'middle';
      c.font = '13px Bungee, Impact, sans-serif'; c.fillStyle = COL.pink; c.fillText(foe.nick.toUpperCase().slice(0, 12), W - 18, 86);
      c.font = '12px Rubik, sans-serif'; c.fillStyle = foe.errors >= VERSUS.maxErrors - 2 ? COL.red : '#fff';
      c.fillText(`${foe.score} pts · ${foe.errors}/${VERSUS.maxErrors} errores`, W - 18, 106);
      bubbles.forEach((b) => { const a = 1 - (now - b.at) / 2; if (a <= 0) return; c.globalAlpha = a; c.textAlign = 'center'; c.font = '28px Bungee, Impact, sans-serif'; c.fillStyle = COL.yel; c.fillText(b.txt, W / 2, H * 0.4 - (1 - a) * 40); c.globalAlpha = 1; });
    },
    onEnd: () => {
      mixer.stop(0.6); clearInterval(tick); room.handlers = {};
      const p = game.players[0];
      const win = outcome === 'win';
      results(`<h2>${win ? '¡GANASTE!' : 'PERDISTE'}</h2><p class="note">${esc(song.title)} · aguantaste hasta x${speedAt(game.now).toFixed(2)}</p>
        <div class="vs"><div class="${win ? 'win' : ''}"><strong style="color:${COL.grn}">${esc(me.nickname)}</strong><div class="score">${p.score}</div><p>${p.errors} errores</p></div>
        <div class="${win ? '' : 'win'}"><strong style="color:${COL.pink}">${esc(foe.nick)}</strong><div class="score">${foe.score}</div><p>${foe.errors} errores</p></div></div>`,
      [{ label: 'Volver a la sala', go: onExit }]);
    },
  });

  game.addNotes(loopNotes(1)); // aparte, para que cada vuelta tenga su propio tamaño de ficha

  room.on('state', (s) => Object.assign(foe, s));
  room.on('react', (r) => bubbles.push({ txt: r.txt, at: game.now }));
  room.on('dead', () => { foe.errors = Math.max(foe.errors, VERSUS.maxErrors); foe.alive = false; if (!over) { over = true; outcome = 'win'; game.finish(); } });
  room.on('bye', () => { if (!over) { over = true; outcome = 'win'; game.finish(); } });
  const tick = setInterval(() => { const p = game.players[0]; room.send('state', { score: p.score, errors: p.errors, combo: p.combo, alive: p.alive }); }, 250);
  setupReactions(room, (txt) => bubbles.push({ txt, at: game.now }));

  if (location.search.includes('debug')) { window.__game = game; window.__mixer = mixer; }
  enterGame({ pausable: false, reactions: true });
  mixer.start(room.toCtxTime(startAt, ctx()), { loop: true });
  game.start();
}

// =====================================================================
// DÚO ONLINE (cooperativo)
// Cada uno toca su instrumento. Si fallas, tu instrumento deja de sonar
// (para ti y para tu compañero) hasta que vuelvas a acertar.
// =====================================================================
export async function playDuo({ room, song, myInst, partnerInst, chart: full, chartId, diff, startAt, me, onExit }) {
  const chart = cutChart(full, song.cut);
  const names = ['teclado', 'percusion', 'bajo', 'guiro', 'resto'].filter((n) => song.stems?.[n] || song.local?.[n]);
  const tracks = await loadTracks(song, names, 1.2);
  const mixer = new Mixer(); mixer.offsetMs = settings.offsetMs;
  for (const [n, b] of Object.entries(tracks)) mixer.add(n, b);
  const notes = toPlayNotes(chart);
  const endT = Math.max(lastEnd(notes) + 1, mixer.duration);
  const mate = { nick: room.other()?.nick || 'Compañero', score: 0, on: true };
  const bubbles = [];
  let myOn = true;
  const gate = (on) => { if (on === myOn) return; myOn = on; mixer.set(myInst, on); room.send('gate', { inst: myInst, on }); };

  const game = new Game(cv(), {
    players: [{ name: `${me.nickname} · ${KINDS[myInst]}`, color: COL.cyan }],
    // look: LOOK[diff], minGap: MIN_GAP[diff]
    notes, look: lookFor(notes, diff), lives: 1e9, showLives: false, endT,
    beats: beatsOf(chart, mixer.duration), clock: () => mixer.songTime(),
    onEvent: (e) => { if (e.type === 'hit') gate(true); if (e.type === 'miss') gate(false); },
    overlay: (c, W, H, now) => {
      c.fillStyle = 'rgba(22,8,34,.75)'; c.fillRect(W - 170, 70, 160, 52);
      c.textAlign = 'right'; c.textBaseline = 'middle';
      c.font = '13px Bungee, Impact, sans-serif'; c.fillStyle = mate.on ? COL.yel : COL.red;
      c.fillText(`${mate.nick.slice(0, 10).toUpperCase()} · ${KINDS[partnerInst].toUpperCase()}`, W - 18, 86);
      c.font = '12px Rubik, sans-serif'; c.fillStyle = '#fff';
      c.fillText(`${mate.score} pts · ${mate.on ? 'sonando' : 'en silencio'}`, W - 18, 106);
      bubbles.forEach((b) => { const a = 1 - (now - b.at) / 2; if (a <= 0) return; c.globalAlpha = a; c.textAlign = 'center'; c.font = '28px Bungee, Impact, sans-serif'; c.fillStyle = COL.yel; c.fillText(b.txt, W / 2, H * 0.4 - (1 - a) * 40); c.globalAlpha = 1; });
    },
    onEnd: async (g) => {
      mixer.stop(0.8); clearInterval(tick);
      const p = g.players[0];
      room.send('state', { score: p.score, done: true });
      await new Promise((r) => setTimeout(r, 700));
      room.handlers = {};
      if (chartId) await saveScore({ chart_id: chartId, mode: 'duo', score: p.score, max_combo: p.maxCombo, misses: p.cnt.m });
      const total = p.score + mate.score;
      results(`<h2>¡${total} PUNTOS EN DÚO!</h2><p class="note">${esc(song.title)} · ${DIFFS[diff]}</p>
        <div class="vs"><div><strong style="color:${COL.cyan}">${esc(me.nickname)}</strong><p>${KINDS[myInst]}</p><div class="score">${p.score}</div><p>${p.cnt.m} errores</p></div>
        <div><strong style="color:${COL.yel}">${esc(mate.nick)}</strong><p>${KINDS[partnerInst]}</p><div class="score">${mate.score}</div></div></div>`,
      [{ label: 'Volver a la sala', go: onExit }]);
    },
  });

  room.on('state', (s) => { mate.score = s.score ?? mate.score; });
  room.on('gate', (g) => { if (g.inst === partnerInst) { mate.on = g.on; mixer.set(partnerInst, g.on); } });
  room.on('react', (r) => bubbles.push({ txt: r.txt, at: game.now }));
  room.on('bye', () => { mate.nick += ' (se fue)'; mixer.set(partnerInst, true); });
  const tick = setInterval(() => room.send('state', { score: game.players[0].score }), 500);
  setupReactions(room, (txt) => bubbles.push({ txt, at: game.now }));

  if (location.search.includes('debug')) { window.__game = game; window.__mixer = mixer; }
  enterGame({ pausable: false, reactions: true });
  mixer.start(room.toCtxTime(startAt, ctx()));
  game.start();
}

function setupReactions(room, local) {
  $('reacts').innerHTML = REACTIONS.map((r, i) => `<button data-i="${i}">${esc(r)}</button>`).join('');
  let last = 0;
  $('reacts').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (performance.now() - last < 800) return;
    last = performance.now();
    const txt = REACTIONS[+b.dataset.i];
    room.send('react', { txt }); local(txt);
  };
}
