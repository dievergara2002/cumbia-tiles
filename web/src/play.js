// =====================================================================
// Partidas: solo / batalla en un celular / versus online / dúo online.
// Une el motor (engine.js), el audio (audio.js) y la sala (net.js).
// =====================================================================
import { Game } from './engine.js';
import { Mixer, loadBuffer, cutBuffer, ctx, END_FADE } from './audio.js';
import { toPlayNotes, tempoFns, lookFor, cutChart } from './chart.js';
import { audioUrl, saveScore, saveDuel, ranking } from './supa.js';
import { HIT_Y, VERSUS, LAPS, lapRate, COL, REACTIONS, KINDS, DIFFS } from './config.js';
import { $, esc, busy, unbusy, settings } from './ui.js';
import aplausosUrl from './sonidos/aplausos.mp3?url';
import vida1 from './sonidos/vida-1.mp3?url';
import vida2 from './sonidos/vida-2.mp3?url';
import vida3 from './sonidos/vida-3.mp3?url';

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

// En la primera vuelta la música va normal y las fichas bajan cada vez más rápido: parten a velocidad 1 y al final
// (endT) van LAPS.step más rápido. Después se queda ahí, y lo que sube es la música.
const scroll = (t, endT) => 1 + LAPS.step * Math.min(1, Math.max(0, t) / endT);

const lastEnd = (notes) => notes.reduce((m, n) => Math.max(m, n.t + n.dur), 0);

// ---------- aplausos ----------
// Suenan al completar cada vuelta de un tema y al terminar cualquier partida (si perdiste, después del sonido de la vida).
let claps = null;
function applaud() {
  stopClaps();
  const mine = claps = { src: null, gain: null };
  loadBuffer(aplausosUrl).then((buf) => {
    if (claps !== mine) return; // ya salió de los resultados
    const ac = ctx();
    mine.gain = ac.createGain(); mine.gain.connect(ac.destination);
    mine.src = ac.createBufferSource(); mine.src.buffer = buf;
    mine.src.connect(mine.gain); mine.src.start();
  }).catch(() => {}); // sin aplausos, pero los resultados salen igual
}
function stopClaps() {
  const c = claps; claps = null;
  if (!c || !c.src) return;
  const now = ctx().currentTime;
  c.gain.gain.setValueAtTime(1, now); c.gain.gain.linearRampToValueAtTime(0, now + 0.3); c.src.stop(now + 0.35);
}

// ---------- vida perdida ----------
// Suena un segundo de uno de estos audios, al azar y sin repetir hasta que hayan salido los tres.
// Dura menos que la espera del final (1,2 s), así que los aplausos vienen después.
const LOST = [vida1, vida2, vida3];
let bag = [], lostSrc = null;
function lostLife() {
  if (!bag.length) bag = [...LOST];
  loadBuffer(bag.splice(Math.floor(Math.random() * bag.length), 1)[0]).then((buf) => {
    if (lostSrc) try { lostSrc.stop(); } catch (e) { /* ya terminó */ }
    lostSrc = ctx().createBufferSource(); lostSrc.buffer = buf;
    lostSrc.connect(ctx().destination); lostSrc.start();
  }).catch(() => {});
}

// Hasta v1.10.2: Barney, para retar al que ponía mal la contraseña
// export const barney = () => loadBuffer(vida1).then((buf) => { const s = ctx().createBufferSource(); s.buffer = buf; s.connect(ctx().destination); s.start(); }).catch(() => {});

// ---------- pantalla de juego ----------
function enterGame({ pausable, reactions }) {
  for (const u of [aplausosUrl, ...LOST]) loadBuffer(u).catch(() => {}); // se bajan mientras juega, para que suenen al tiro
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
  $('resActs').onclick = (e) => { const b = e.target.closest('button'); if (b) { stopClaps(); $('results').classList.add('hide'); actions[+b.dataset.i].go(); } };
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
// En solo, al terminar el tema con vidas suenan los aplausos y parte otra vuelta más rápida (LAPS), hasta
// quedarse sin vidas o terminar desde la pausa. once = una sola vuelta (batalla y «Probar» del editor).
// =====================================================================
export async function playLocal({ song, chart: full, chartId, diff, two, me, onExit, once = two }) {
  const chart = cutChart(full, song.cut);
  const tracks = await loadTracks(song, ['mix']); // antes: ..., 1.2); ahora el final lo apaga el Mixer
  const mixer = new Mixer(); mixer.offsetMs = settings.offsetMs;
  mixer.add('mix', tracks.mix);
  const notes = toPlayNotes(chart), look = lookFor(notes, diff);
  const endT = Math.max(lastEnd(notes) + 0.7, Math.min(lastEnd(notes) + 2.2, tracks.mix.duration + 0.2));
  const players = two
    ? [{ name: settings.n2 || 'Arriba', color: COL.pink, rot: true }, { name: settings.n1 || 'Abajo', color: COL.grn }]
    : [{ name: '', color: COL.pink }];

  let laps = 0, lapEnd = endT, lapFrom = 0; // vueltas completas, fin de la vuelta actual y partida de la que viene
  const beats = beatsOf(chart, tracks.mix.duration), beats0 = beats.filter((t) => t <= endT);
  const nextLap = () => {
    laps++; applaud();
    // antes: mixer.lap(lapEnd, lapRate(laps), LAPS.gap)  (la vuelta entera 10 % más rápida, de un salto)
    lapFrom = mixer.lap(lapEnd, lapRate(laps - 1), LAPS.gap, lapRate(laps), endT);
    game.addNotes(notes.map((n) => ({ ...n, t: n.t + lapFrom })));
    beats.splice(beats.findLastIndex((t) => t <= lapEnd) + 1);
    beats.push(...beats0.map((t) => t + lapFrom));
    lapEnd = lapFrom + endT;
  };
  const game = new Game(cv(), {
    // look: LOOK[diff], minGap: MIN_GAP[diff]
    players, notes, look, lives: settings.lives, endT: once ? endT : Infinity,
    endOnDeath: two, // en la batalla, cuando uno pierde se acaba para los dos
    beats, clock: () => mixer.songTime(), speedAt: (t) => scroll(t, endT), shown: (t) => scroll(t, endT) * mixer.rate,
    overlay: once ? null : (c, W, H, now) => {
      const p = game.players[0];
      if (p.alive && now >= lapEnd) nextLap();
      if (!laps) return;
      const put = (txt, x, y, size, col) => { c.font = `${size}px Bungee, Impact, sans-serif`; c.lineJoin = 'round'; c.lineWidth = Math.max(3, size / 8); c.strokeStyle = COL.bg; c.strokeText(txt, x, y); c.fillStyle = col; c.fillText(txt, x, y); };
      c.textBaseline = 'middle'; c.textAlign = 'right';
      // put('x' + lapRate(laps).toFixed(1), W - 64, 32, 14, COL.cyan);  (ahora la dibuja el motor, con `shown`)
      if (now >= lapFrom || !p.alive) return;
      c.textAlign = 'center';
      put(`¡VUELTA ${laps + 1}!`, W / 2, H * 0.4, Math.min(44, W * 0.11), COL.yel);
      put('CADA VEZ MÁS RÁPIDO', W / 2, H * 0.4 + 38, 18, '#fff');
    },
    onEvent: (e) => { if (e.type === 'miss') lostLife(); /* antes: && game.players.every((p) => !p.alive) */ if (e.type === 'dead') mixer.stop(0.6); },
    onEnd: async (g) => {
      mixer.stop(END_FADE); // antes: 0.8
      if (!laps || g.players.every((p) => !p.alive)) applaud(); // al salir desde la pausa con vueltas listas ya sonaron
      const again = { label: two ? 'Revancha' : 'Otra vez', go: () => playLocal({ song, chart: full, chartId, diff, two, me, onExit, once }) };
      const back = { label: 'Menú', go: onExit };
      if (!two) {
        const p = g.players[0], st = Game.stars(p, laps > 0), full = p.alive && p.cnt.m === 0;
        if (chartId && me) await saveScore({ chart_id: chartId, mode: 'solo', score: p.score, max_combo: p.maxCombo, misses: p.cnt.m });
        const rank = chartId ? await rankingHTML(chartId, me?.user.id) : '';
        results(`<h2>${laps ? `¡${laps} ${laps > 1 ? 'VUELTAS' : 'VUELTA'}!` : p.alive ? (full ? '¡FULL COMBO!' : '¡TERMINASTE!') : '¡TE CAÍSTE!'}</h2>${starHTML(st)}<div class="score">${p.score}</div>
          <p class="note">${esc(song.title)} · ${DIFFS[diff]}</p>${statHTML(p)}${rank}`, [again, back]);
      } else {
        const [top, bot] = g.players;
        // const sc = (p) => p.score + (p.alive ? 1e-3 : 0);  (antes ganaba el de más puntos aunque hubiera perdido)
        const sc = (p) => p.score + (p.alive ? 1e9 : 0);
        const win = sc(top) === sc(bot) ? null : sc(top) > sc(bot) ? top : bot;
        const card = (p) => `<div class="${p === win ? 'win' : ''}"><strong style="color:${p.color}">${esc(p.name)}</strong>${starHTML(Game.stars(p))}<div class="score">${p.score}</div><p>${p.cnt.m} errores · combo ${p.maxCombo}</p></div>`;
        results(`<h2>${win ? '¡GANÓ ' + esc(win.name.toUpperCase()) + '!' : '¡EMPATE!'}</h2><div class="vs">${card(bot)}${card(top)}</div>`, [again, back]);
      }
    },
  });

  // pausa
  // con una vuelta lista, salir termina la partida y guarda el puntaje
  $('pause').onclick = () => { $('quit').textContent = laps ? 'Terminar y guardar puntaje' : 'Volver al menú'; game.paused = true; mixer.pause(); $('pmenu').classList.remove('hide'); };
  $('resume').onclick = () => { $('pmenu').classList.add('hide'); mixer.resume().then(() => { game.paused = false; }); };
  $('restart').onclick = () => { $('pmenu').classList.add('hide'); game.stop(); mixer.stop(); stopClaps(); playLocal({ song, chart: full, chartId, diff, two, me, onExit, once }); };
  $('quit').onclick = () => { $('pmenu').classList.add('hide'); if (laps) { stopClaps(); game.finish(); return; } game.stop(); mixer.stop(); leaveGame(); onExit(); };
  document.onvisibilitychange = () => { if (document.hidden && game.on && !game.paused) $('pause').onclick(); };

  if (location.search.includes('debug')) window.__game = game; // para pruebas automáticas
  enterGame({ pausable: true, reactions: false });
  mixer.start(mixer.ac.currentTime + look + 0.8);
  game.start();
}

// Avisa si el otro jugador cerró el juego o perdió la conexión por más de 8 segundos
function watchFoe(room, gone) {
  let t = 0;
  room.on('peers', () => {
    if (room.other()) { clearTimeout(t); t = 0; } else t ||= setTimeout(gone, 8000);
  });
  return () => clearTimeout(t);
}

// =====================================================================
// VERSUS ONLINE (supervivencia)
// El tema se repite. Vuelta 1 = Tranqui, 2 = Movida, 3+ = Ultra villera.
// La velocidad sube cada VERSUS.rampEvery segundos. Pierde el primero que
// llega a VERSUS.maxErrors errores.
// =====================================================================
export async function playVersus({ room, song, charts: fulls, startAt, me, matchId, onExit }) {
  const foeId = room.other()?.id;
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

  // la música se apura en cada vuelta; entre eso y la subida cada 15 s no se pasa de VERSUS.maxSpeed
  const rateAt = (t) => lapRate(Math.floor(Math.max(0, t) / D));
  // antes: Math.min(VERSUS.maxSpeed, ...)
  const speedAt = (t) => Math.min(Math.max(1, VERSUS.maxSpeed / rateAt(t)), 1 + VERSUS.speedStep * Math.floor(Math.max(0, t) / VERSUS.rampEvery));
  const game = new Game(cv(), {
    players: [{ name: me.nickname, color: COL.grn }],
    // notes: [...loopNotes(0), ...loopNotes(1)], look: LOOK[1], minGap: MIN_GAP[2]
    notes: loopNotes(0), look: HIT_Y / VERSUS.startSpeed, lives: VERSUS.maxErrors, endT: Infinity,
    beats: beatsOf(charts[0], D, 30), clock: () => mixer.songTime(), speedAt,
    onEvent: (e) => {
      if (e.type === 'miss') lostLife();
      if (e.type === 'dead' && !over) { over = true; outcome = 'lose'; room.send('dead'); setTimeout(() => game.finish(), 1200); }
    },
    overlay: (c, W, H, now) => {
      if (now > (loaded - 1) * D - 4) { game.addNotes(loopNotes(loaded)); mixer.lap(loaded * D, lapRate(loaded)); loaded++; }
      c.fillStyle = 'rgba(22,8,34,.75)'; c.fillRect(W - 150, 70, 140, 52);
      c.textAlign = 'right'; c.textBaseline = 'middle';
      c.font = '13px Bungee, Impact, sans-serif'; c.fillStyle = COL.pink; c.fillText(foe.nick.toUpperCase().slice(0, 12), W - 18, 86);
      c.font = '12px Rubik, sans-serif'; c.fillStyle = foe.errors >= VERSUS.maxErrors - 2 ? COL.red : '#fff';
      c.fillText(`${foe.score} pts · ${foe.errors}/${VERSUS.maxErrors} errores`, W - 18, 106);
      bubbles.forEach((b) => { const a = 1 - (now - b.at) / 2; if (a <= 0) return; c.globalAlpha = a; c.textAlign = 'center'; c.font = '28px Bungee, Impact, sans-serif'; c.fillStyle = COL.yel; c.fillText(b.txt, W / 2, H * 0.4 - (1 - a) * 40); c.globalAlpha = 1; });
    },
    onEnd: () => {
      mixer.stop(0.6); clearInterval(tick); unwatch(); room.handlers = {};
      const p = game.players[0];
      const win = outcome === 'win';
      saveDuel({ match_id: matchId, foe_id: foeId, song_id: song.id, mode: 'versus', score: p.score, foe_score: foe.score, won: win });
      applaud(); // al que pierde le suena primero la vida perdida
      results(`<h2>${win ? '¡GANASTE!' : 'PERDISTE'}</h2><p class="note">${esc(song.title)} · aguantaste hasta x${(speedAt(game.now) * rateAt(game.now)).toFixed(2)}</p>
        <div class="vs"><div class="${win ? 'win' : ''}"><strong style="color:${COL.grn}">${esc(me.nickname)}</strong><div class="score">${p.score}</div><p>${p.errors} errores</p></div>
        <div class="${win ? '' : 'win'}"><strong style="color:${COL.pink}">${esc(foe.nick)}</strong><div class="score">${foe.score}</div><p>${foe.errors} errores</p></div></div>`,
      [{ label: 'Volver a la sala', go: onExit }]);
    },
  });

  game.addNotes(loopNotes(1)); // aparte, para que cada vuelta tenga su propio tamaño de ficha

  room.on('state', (s) => Object.assign(foe, s));
  room.on('react', (r) => bubbles.push({ txt: r.txt, at: game.now }));
  room.on('dead', () => { foe.errors = Math.max(foe.errors, VERSUS.maxErrors); foe.alive = false; if (!over) { over = true; outcome = 'win'; game.finish(); } });
  // room.on('bye', () => { if (!over) { over = true; outcome = 'win'; game.finish(); } });
  const foeGone = () => { if (!over) { over = true; outcome = 'win'; game.finish(); } };
  room.on('bye', foeGone);
  const unwatch = watchFoe(room, foeGone);
  const tick = setInterval(() => { const p = game.players[0]; room.send('state', { score: p.score, errors: p.errors, combo: p.combo, alive: p.alive }); }, 250);
  setupReactions(room, (txt) => bubbles.push({ txt, at: game.now }));

  if (location.search.includes('debug')) { window.__game = game; window.__mixer = mixer; }
  enterGame({ pausable: false, reactions: true });
  // antes: mixer.start(..., { loop: true })  (todas las vueltas a la misma velocidad)
  mixer.start(room.toCtxTime(startAt, ctx()));
  mixer.lap(D, lapRate(1));
  game.start();
}

// =====================================================================
// DÚO ONLINE (cooperativo)
// Cada uno toca su instrumento. Si fallas, tu instrumento deja de sonar
// (para ti y para tu compañero) hasta que vuelvas a acertar.
// Si el tema no tiene instrumentos separados (myInst = null), los dos tocan el tema completo
// y gana el que hace más puntos.
// Cuando uno se queda sin vidas se acaba para los dos y gana el otro.
// =====================================================================
export async function playDuo({ room, song, myInst, partnerInst, chart: full, chartId, diff, lives, startAt, me, matchId, onExit }) {
  const foeId = room.other()?.id;
  const chart = cutChart(full, song.cut);
  const names = !myInst ? ['mix'] : ['teclado', 'percusion', 'bajo', 'guiro', 'resto'].filter((n) => song.stems?.[n] || song.local?.[n]);
  const tracks = await loadTracks(song, names, 1.2);
  const mixer = new Mixer(); mixer.offsetMs = settings.offsetMs;
  for (const [n, b] of Object.entries(tracks)) mixer.add(n, b);
  const notes = toPlayNotes(chart);
  const endT = Math.max(lastEnd(notes) + 1, mixer.duration);
  const mate = { nick: room.other()?.nick || 'Compañero', score: 0, on: true, done: false, gone: false, deadAt: null };
  const bubbles = [];
  let myOn = true;
  const gate = (on) => { if (!myInst || on === myOn) return; myOn = on; mixer.set(myInst, on); room.send('gate', { inst: myInst, on }); };

  const game = new Game(cv(), {
    players: [{ name: myInst ? `${me.nickname} · ${KINDS[myInst]}` : me.nickname, color: COL.cyan }],
    // look: LOOK[diff], minGap: MIN_GAP[diff]
    notes, look: lookFor(notes, diff), lives, endT, // antes: lives: 1e9, showLives: false
    beats: beatsOf(chart, mixer.duration), clock: () => mixer.songTime(), speedAt: (t) => scroll(t, endT),
    onEvent: (e) => { if (e.type === 'hit') gate(true); if (e.type === 'miss') { gate(false); lostLife(); }
      if (e.type === 'dead') { mixer.stop(0.6); room.send('dead', { t: e.p.deadAt }); }
    },
    overlay: (c, W, H, now) => {
      c.fillStyle = 'rgba(22,8,34,.75)'; c.fillRect(W - 170, 70, 160, 52);
      c.textAlign = 'right'; c.textBaseline = 'middle';
      c.font = '13px Bungee, Impact, sans-serif'; c.fillStyle = mate.on ? COL.yel : COL.red;
      c.fillText(mate.nick.slice(0, 10).toUpperCase() + (partnerInst ? ` · ${KINDS[partnerInst].toUpperCase()}` : ''), W - 18, 86);
      c.font = '12px Rubik, sans-serif'; c.fillStyle = '#fff';
      c.fillText(`${mate.score} pts` + (partnerInst ? ` · ${mate.on ? 'sonando' : 'en silencio'}` : ''), W - 18, 106);
      bubbles.forEach((b) => { const a = 1 - (now - b.at) / 2; if (a <= 0) return; c.globalAlpha = a; c.textAlign = 'center'; c.font = '28px Bungee, Impact, sans-serif'; c.fillStyle = COL.yel; c.fillText(b.txt, W / 2, H * 0.4 - (1 - a) * 40); c.globalAlpha = 1; });
    },
    onEnd: async (g) => {
      mixer.stop(END_FADE); /* antes: 0.8 */ clearInterval(tick); unwatch(); applaud();
      const p = g.players[0];
      room.send('state', { score: p.score, done: true });
      // antes: siempre 700 ms. Ahora espera los puntos finales del otro (hasta 3 s), para que el ganador sea el correcto
      for (let i = 0; i < 30 && !mate.done && !mate.gone && mate.deadAt === null; i++) await new Promise((r) => setTimeout(r, 100));
      room.handlers = {};
      if (chartId) await saveScore({ chart_id: chartId, mode: 'duo', score: p.score, max_combo: p.maxCombo, misses: p.cnt.m });
      const total = p.score + mate.score;
      const fell = !p.alive || mate.deadAt !== null;
      let won;
      if (!p.alive && mate.deadAt !== null) won = p.deadAt === mate.deadAt ? null : p.deadAt > mate.deadAt; // cayeron casi juntos: gana el que aguantó más
      else if (!p.alive) won = false;
      else won = fell || mate.gone ? true : p.score === mate.score ? null : p.score > mate.score;
      saveDuel({ match_id: matchId, foe_id: foeId, song_id: song.id, mode: 'duo', difficulty: diff, score: p.score, foe_score: mate.score, won });
      const title = myInst && !fell ? `¡${total} PUNTOS EN DÚO!` : won === null ? '¡EMPATE!' : won ? '¡GANASTE!' : `¡GANÓ ${esc(mate.nick.toUpperCase())}!`;
      results(`<h2>${title}</h2><p class="note">${esc(song.title)} · ${DIFFS[diff]}${fell && won !== null ? ` · ${won ? esc(mate.nick) + ' se quedó' : 'te quedaste'} sin vidas` : ''}</p>
        <div class="vs"><div class="${won ? 'win' : ''}"><strong style="color:${COL.cyan}">${esc(me.nickname)}</strong><p>${KINDS[myInst] || ''}</p><div class="score">${p.score}</div><p>${p.cnt.m} errores</p></div>
        <div class="${won === false ? 'win' : ''}"><strong style="color:${COL.yel}">${esc(mate.nick)}</strong><p>${KINDS[partnerInst] || ''}</p><div class="score">${mate.score}</div></div></div>`,
      [{ label: 'Volver a la sala', go: onExit }]);
    },
  });

  room.on('state', (s) => { mate.score = s.score ?? mate.score; if (s.done) mate.done = true; });
  room.on('gate', (g) => { if (g.inst === partnerInst) { mate.on = g.on; mixer.set(partnerInst, g.on); } });
  room.on('react', (r) => bubbles.push({ txt: r.txt, at: game.now }));
  // si me tocó perder a mí primero, solo se anota: la partida ya se está cerrando
  room.on('dead', (d) => { mate.deadAt = d.t ?? 0; if (game.players[0].alive) game.finish(); });
  // room.on('bye', () => { mate.nick += ' (se fue)'; mixer.set(partnerInst, true); });
  const mateGone = () => { if (mate.gone || mate.done) return; mate.gone = true; mate.nick += ' (se fue)'; mixer.set(partnerInst, true); };
  room.on('bye', mateGone);
  const unwatch = watchFoe(room, mateGone);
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
