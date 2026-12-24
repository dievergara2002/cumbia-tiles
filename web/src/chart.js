// =====================================================================
// Formato de ficha (JSON), versión 1. Es el mismo que genera el
// pipeline de Python y el que guarda el editor.
//
// {
//   "format": 1,
//   "kind": "solo" | "teclado" | "percusion" | "bajo" | "guiro",
//   "difficulty": 0 | 1 | 2,
//   "tempo": { "bpm": 100, "offset": 0.52, "beats": [0.52, 1.12, ...] },
//   "notes": [ { "b": 4, "l": 1, "d": 0 }, { "b": 4.5, "l": 2, "d": 2 } ]
// }
//
// b = pulso donde cae la ficha (negra = 1, corchea = 0,5, semicorchea = 0,25)
// l = carril 0..3 (izquierda a derecha)
// d = duración en pulsos (0 = toque; >0 = ficha larga, por ejemplo 2 = blanca)
// Un acorde son dos fichas con el mismo b y distinto l.
// tempo.beats (opcional) = segundos de cada pulso, para temas que no van
// perfectamente parejos. Sin beats se usa offset + b * 60 / bpm.
// =====================================================================
import { LANES, SPEED, TILE_H, HIT_Y } from './config.js';

export function tempoFns(tempo) {
  const spb = 60 / (tempo.bpm || 100);
  const off = tempo.offset || 0;
  const bt = tempo.beats;
  if (bt && bt.length > 1) {
    const n = bt.length;
    const first = bt[1] - bt[0];
    const last = (bt[n - 1] - bt[0]) / (n - 1);
    const toSec = (b) => {
      if (b <= 0) return bt[0] + b * first;
      if (b >= n - 1) return bt[n - 1] + (b - (n - 1)) * last;
      const i = Math.floor(b);
      return bt[i] + (bt[i + 1] - bt[i]) * (b - i);
    };
    const toBeat = (s) => {
      if (s <= bt[0]) return (s - bt[0]) / first;
      if (s >= bt[n - 1]) return n - 1 + (s - bt[n - 1]) / last;
      let lo = 0, hi = n - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (bt[m] <= s) lo = m; else hi = m; }
      return lo + (s - bt[lo]) / (bt[lo + 1] - bt[lo]);
    };
    return { toSec, toBeat };
  }
  return { toSec: (b) => off + b * spb, toBeat: (s) => (s - off) / spb };
}

// Regla de Diego: nunca se necesitan más de 2 dedos. Una ficha larga ocupa un dedo hasta que termina
// (más un pelo para soltarla). Recibe fichas en segundos ya ordenadas y devuelve las que no caben.
export function extraFingers(play) {
  const extra = new Set();
  let busy = [];
  for (const n of play) {
    busy = busy.filter((end) => end > n.t);
    if (busy.length >= 2) extra.add(n);
    else busy.push(n.t + (n.dur > 0 ? n.dur + 0.1 : 0.04));
  }
  return extra;
}

// Ficha → lista para jugar en segundos, ordenada. shift = segundos a sumar (para loops).
export function toPlayNotes(chart, shift = 0) {
  const { toSec } = tempoFns(chart.tempo);
  // return chart.notes.map(...).sort(...)  (antes, sin el límite de 2 dedos)
  const play = chart.notes
    .map((n) => {
      const t = toSec(n.b);
      return { t: t + shift, lane: n.l, dur: n.d > 0 ? toSec(n.b + n.d) - t : 0 };
    })
    .sort((a, b) => a.t - b.t || a.lane - b.lane);
  const extra = extraFingers(play);
  return play.filter((n) => !extra.has(n));
}

// Segundos entre una fila de fichas y la siguiente (las fichas miden justo eso, para que queden pegadas).
// Se ignora el 10 % más apretado, para que un adorno suelto no achique todas las fichas.
export function rowGap(notes) {
  const gaps = [];
  let last = null;
  for (const n of notes) {
    if (last !== null && n.t - last <= 0.04) continue; // acorde
    if (last !== null) gaps.push(n.t - last);
    last = n.t;
  }
  if (!gaps.length) return 0.5;
  gaps.sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length * 0.1)];
}

// Segundos que tarda una ficha en bajar hasta la línea, según el tema y la dificultad
export function lookFor(notes, diff) {
  const [min, max] = SPEED[diff];
  return HIT_Y / Math.max(min, Math.min(max, TILE_H / rowGap(notes)));
}

// Recorte del tema: cut = { a, b } en segundos del audio original (null = completo).
// Las fichas se guardan siempre con los tiempos del audio original; recién al jugar se corren.
export function cutChart(chart, cut) {
  if (!cut) return chart;
  const { toSec, toBeat } = tempoFns(chart.tempo), end = toBeat(cut.b);
  const tempo = { ...chart.tempo, offset: (chart.tempo.offset || 0) - cut.a };
  if (chart.tempo.beats) tempo.beats = chart.tempo.beats.map((t) => t - cut.a);
  const notes = chart.notes
    .filter((n) => toSec(n.b) >= cut.a - 0.01 && toSec(n.b) < cut.b - 0.05)
    .map((n) => (n.b + n.d > end ? { ...n, d: end - n.b } : n));
  return { ...chart, tempo, notes };
}
// Lo que dura el tema al jugarlo
export const songLen = (song) => (song.cut ? song.cut.b - song.cut.a : song.duration);

export function sortNotes(notes) {
  return notes.sort((a, b) => a.b - b.b || a.l - b.l);
}

// Revisa que la ficha se pueda jugar. Devuelve una lista de problemas (vacía = ok).
export function validate(chart) {
  const errs = [];
  if (!chart || chart.format !== 1) errs.push('Formato desconocido');
  if (!chart.tempo || !(chart.tempo.bpm > 0)) errs.push('Falta el tempo (bpm)');
  const notes = sortNotes([...(chart.notes || [])]);
  const busyUntil = new Array(LANES).fill(-Infinity);
  const perBeat = new Map();
  for (const n of notes) {
    if (!(n.l >= 0 && n.l < LANES) || !Number.isInteger(n.l)) errs.push(`Carril inválido en pulso ${n.b}`);
    if (!(n.d >= 0)) errs.push(`Duración inválida en pulso ${n.b}`);
    const k = n.b.toFixed(4);
    perBeat.set(k, (perBeat.get(k) || 0) + 1);
    if (perBeat.get(k) > 2) errs.push(`Más de 2 fichas juntas en pulso ${n.b}`);
    if (n.b < busyUntil[n.l] - 1e-6) errs.push(`Fichas encimadas en carril ${n.l + 1}, pulso ${n.b}`);
    busyUntil[n.l] = n.b + Math.max(n.d, 0.001);
  }
  if (!errs.length) {
    const { toSec } = tempoFns(chart.tempo);
    const play = notes.map((n) => ({ b: n.b, t: toSec(n.b), dur: n.d > 0 ? toSec(n.b + n.d) - toSec(n.b) : 0 }));
    for (const n of extraFingers(play)) errs.push(`Se necesitan 3 dedos en pulso ${n.b}`);
  }
  return [...new Set(errs)];
}

export function emptyChart(kind, difficulty, tempo) {
  return { format: 1, kind, difficulty, tempo: tempo || { bpm: 100, offset: 0 }, notes: [] };
}
