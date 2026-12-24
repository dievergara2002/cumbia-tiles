// Pruebas del formato de fichas y del armado automático: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { tempoFns, toPlayNotes, cutChart, validate, rowGap, lookFor } from '../src/chart.js';
import { analyze, buildChart } from '../src/autochart.js';

test('tempo constante: pulso ↔ segundos', () => {
  const { toSec, toBeat } = tempoFns({ bpm: 120, offset: 0.5 });
  assert.equal(toSec(4), 2.5);
  assert.equal(toBeat(2.5), 4);
});

test('tempo con lista de pulsos (interpola y extrapola)', () => {
  const { toSec, toBeat } = tempoFns({ bpm: 100, beats: [1, 1.6, 2.2, 2.8] });
  assert.ok(Math.abs(toSec(1.5) - 1.9) < 1e-9);
  assert.ok(Math.abs(toSec(5) - 4.0) < 1e-9);
  assert.ok(Math.abs(toBeat(1.9) - 1.5) < 1e-9);
});

test('notas en segundos, acordes y fichas largas', () => {
  const chart = { format: 1, tempo: { bpm: 60, offset: 0 }, notes: [{ b: 2, l: 1, d: 2 }, { b: 1, l: 3, d: 0 }, { b: 1, l: 0, d: 0 }] };
  const n = toPlayNotes(chart, 10);
  assert.deepEqual(n.map((x) => [x.t, x.lane, x.dur]), [[11, 0, 0], [11, 3, 0], [12, 1, 2]]);
});

test('validate detecta encimadas y acordes de 3', () => {
  const ok = { format: 1, tempo: { bpm: 100 }, notes: [{ b: 0, l: 0, d: 2 }, { b: 2, l: 0, d: 0 }, { b: 1, l: 1, d: 0 }] };
  assert.deepEqual(validate(ok), []);
  const bad = { format: 1, tempo: { bpm: 100 }, notes: [{ b: 0, l: 0, d: 2 }, { b: 1, l: 0, d: 0 }, { b: 3, l: 1, d: 0 }, { b: 3, l: 2, d: 0 }, { b: 3, l: 3, d: 0 }] };
  const e = validate(bad);
  assert.ok(e.some((x) => x.includes('encimadas')));
  assert.ok(e.some((x) => x.includes('Más de 2')));
});

test('fichas automáticas: detecta 100 BPM y respeta las reglas', async () => {
  const sr = 22050, secs = 40, n = sr * secs, x = new Float32Array(n);
  let seed = 1; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const beat = 0.6;
  for (let k = 0; k * beat / 2 < secs - 1; k++) {
    const t0 = Math.floor((1 + k * beat / 2) * sr), strong = k % 2 === 0;
    for (let i = 0; i < sr * 0.08 && t0 + i < n; i++) {
      const env = Math.exp(-i / (sr * 0.02));
      x[t0 + i] += strong ? 0.8 * env * Math.sin(2 * Math.PI * 60 * i / sr) : 0.3 * env * rnd();
    }
  }
  const an = await analyze([x], sr);
  assert.ok(Math.abs(an.bpm - 100) < 2, 'bpm ' + an.bpm);
  for (const d of [0, 1, 2]) {
    const c = buildChart(an, d);
    assert.deepEqual(validate(c), [], 'dificultad ' + d);
    assert.ok(c.notes.length > 20);
    const play = toPlayNotes(c);
    const single = play.filter((p, i) => !play.some((q, j) => j !== i && Math.abs(q.t - p.t) < 0.01));
    for (let i = 1; i < single.length; i++) if (single[i].t - single[i - 1].t < 0.3) assert.notEqual(single[i].lane, single[i - 1].lane);
  }
});

test('tamaño y velocidad de las fichas salen del tema', () => {
  const cada = (s, n = 40) => Array.from({ length: n }, (_, i) => ({ t: i * s, lane: i % 4, dur: 0 }));
  assert.ok(Math.abs(rowGap(cada(0.25)) - 0.25) < 1e-9);
  // los acordes no cuentan como fila aparte, y un adorno suelto no achica todo
  assert.ok(Math.abs(rowGap(cada(0.3).flatMap((n) => [n, { ...n, lane: (n.lane + 2) % 4 }])) - 0.3) < 1e-9);
  assert.ok(rowGap([...cada(0.3), { t: 1.55, lane: 0, dur: 0 }].sort((a, b) => a.t - b.t)) > 0.29);
  assert.equal(rowGap([]), 0.5);
  // 4 filas por segundo = 1 pantalla por segundo = 0,8 s hasta la línea
  assert.ok(Math.abs(lookFor(cada(0.25), 1) - 0.8) < 1e-9);
  // nunca más rápido ni más lento que los límites de la dificultad
  assert.ok(Math.abs(lookFor(cada(0.1), 2) - 0.8 / 1.4) < 1e-9);
  assert.ok(Math.abs(lookFor(cada(2), 0) - 0.8 / 0.45) < 1e-9);
});

test('recortar el tema: corre los tiempos y saca las fichas de afuera', () => {
  const beats = Array.from({ length: 41 }, (_, i) => 0.3 + i * 0.5);
  for (const tempo of [{ bpm: 120, offset: 0.3 }, { bpm: 120, beats }]) {
    const chart = { format: 1, kind: 'solo', difficulty: 1, tempo, notes: [{ b: 2, l: 0, d: 0 }, { b: 10, l: 1, d: 0 }, { b: 19, l: 2, d: 4 }, { b: 20, l: 3, d: 0 }] };
    const out = toPlayNotes(cutChart(chart, { a: 5.3, b: 10.3 }));
    assert.deepEqual(out.map((n) => n.lane), [1, 2]);
    assert.ok(Math.abs(out[0].t) < 1e-6);
    assert.ok(Math.abs(out[1].t + out[1].dur - 5) < 1e-6);
    assert.equal(cutChart(chart, null), chart);
  }
});

test('fichas automáticas: siguen el patrón de cumbia y sostienen los sonidos largos', async () => {
  const sr = 22050, spb = 60 / 95, beats = 48, x = new Float32Array(Math.ceil(sr * (beats * spb + 1)));
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const add = (b, len, fn) => { const i0 = Math.round((0.35 + b * spb) * sr); for (let i = 0; i < len * sr && i0 + i < x.length; i++) x[i0 + i] += fn(i / sr); };
  const largas = [];
  for (let b = 0; b < beats; b++) {
    add(b, 0.2, (t) => 0.5 * Math.sin(2 * Math.PI * 60 * t) * Math.exp(-t * 18));
    for (const [o, g, l] of [[0, 0.22, 0.16], [0.5, 0.14, 0.06], [0.75, 0.14, 0.06]]) add(b + o, l, (t) => g * rnd() * Math.exp(-t * 3 / l));
    if (b % 8 === 4 && b < beats - 4) {
      largas.push(b);
      add(b, 3 * spb, (t) => 0.13 * Math.min(1, t / 0.01) * [1, 2, 3, 4].reduce((m, h) => m + Math.sin(2 * Math.PI * 587 * h * t) / h, 0));
    }
  }
  const an = await analyze([x], sr), corrido = Math.round((an.beatTimes[0] - 0.35) / spb);
  for (const d of [0, 1, 2]) {
    const c = buildChart(an, d);
    assert.deepEqual(validate(c), [], 'dificultad ' + d);
    // nada en la semicorchea donde no suena nada
    assert.equal(c.notes.filter((n) => n.b % 1 === 0.25).length, 0);
    assert.ok(c.notes.filter((n) => n.b % 1 === 0).length > beats * 0.6);
    for (const b of largas) assert.ok(c.notes.some((n) => n.b + corrido === b && n.d >= 2 && n.d <= 3), `larga en ${b}, dificultad ${d}`);
  }
});

// Regla de Diego: con una larga en el carril 3 no viene nada en el 4 mientras se mantiene ni justo al soltarla
// (y lo mismo con el 2 y el 1), porque habría que cruzar los dedos.
const cruces = (play) => play.filter((h) => h.dur > 0 && (h.lane === 1 || h.lane === 2) &&
  play.some((n) => n !== h && n.lane === (h.lane === 1 ? 0 : 3) && n.t >= h.t - 0.001 && n.t < h.t + h.dur + 0.4)).length;

test('las fichas siguen el ritmo con swing, son hartas en Villera y nunca cruzan los dedos', async () => {
  // güiro y teclado adelantados, como en las cumbias de verdad: caen en 0,42 y 0,71 del pulso
  const sr = 22050, spb = 0.66, beats = 120, x = new Float32Array(Math.ceil(sr * (beats * spb + 1)));
  let seed = 5; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const add = (b, len, f) => { const i0 = Math.round((0.35 + b * spb) * sr); for (let i = 0; i < len * sr && i0 + i < x.length; i++) x[i0 + i] += f(i / sr); };
  for (let b = 0; b < beats; b++) {
    add(b, 0.2, (t) => 0.5 * Math.sin(2 * Math.PI * 60 * t) * Math.exp(-t * 18));
    for (const o of [0, 0.42, 0.71]) add(b + o, 0.07, (t) => 0.2 * rnd() * Math.exp(-t * 45));
    const hz = [440, 494, 523, 587, 659, 587, 523][(b * 3) % 7], largo = b % 4 === 1 ? 2 : 0.3;
    add(b, largo * spb, (t) => 0.13 * Math.min(1, t / 0.01) * [1, 2, 3].reduce((m, h) => m + Math.sin(2 * Math.PI * hz * h * t) / h, 0));
  }
  const an = await analyze([x], sr), cuantas = [];
  for (const d of [0, 1, 2]) {
    const c = buildChart(an, d), play = toPlayNotes(c);
    assert.deepEqual(validate(c), []);
    assert.equal(play.length, c.notes.length);
    assert.equal(cruces(play), 0, 'dedos cruzados, dificultad ' + d);
    // todas al ritmo: a menos de 35 ms de un golpe de verdad
    const lejos = play.filter((n) => { const b = (n.t - 0.35) / spb, f = b - Math.floor(b); return Math.min(...[0, 0.42, 0.71, 1].map((o) => Math.abs(f - o))) * spb > 0.035; });
    assert.ok(lejos.length <= play.length * 0.02, `${lejos.length} de ${play.length} fuera de ritmo, dificultad ${d}`);
    assert.ok(play.some((n) => n.dur > 0));
    cuantas.push(play.length);
  }
  assert.ok(cuantas[0] < cuantas[1] && cuantas[1] < cuantas[2], cuantas.join(' '));
});

test('nunca más de 2 dedos: con una larga apretada cabe solo una ficha más', () => {
  const tempo = { bpm: 60, offset: 0 }, c = (notes) => ({ format: 1, tempo, notes });
  const malo = c([{ b: 0, l: 0, d: 4 }, { b: 2, l: 2, d: 0 }, { b: 2, l: 3, d: 0 }, { b: 4, l: 1, d: 0 }, { b: 4, l: 2, d: 0 }, { b: 6, l: 1, d: 0 }, { b: 6, l: 2, d: 0 }]);
  assert.deepEqual(toPlayNotes(malo).map((n) => [n.t, n.lane]), [[0, 0], [2, 2], [4, 1], [6, 1], [6, 2]]);
  assert.equal(validate(malo).filter((e) => e.includes('3 dedos')).length, 2);
  const bueno = c([{ b: 0, l: 0, d: 4 }, { b: 2, l: 2, d: 0 }, { b: 3, l: 3, d: 0 }]);
  assert.equal(toPlayNotes(bueno).length, 3);
  assert.deepEqual(validate(bueno), []);
});

test('fichas automáticas: siguen el cambio de velocidad de un enganchado y suben con la dificultad', async () => {
  const sr = 22050, partes = [[86, 48], [104, 60]], pulsos = [];
  let t = 0.5; for (const [bpm, n] of partes) { for (let b = 0; b < n; b++) pulsos.push([t + b * 60 / bpm, 60 / bpm]); t += n * 60 / bpm; }
  const x = new Float32Array(Math.ceil(sr * (t + 1)));
  let seed = 3; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const add = (at, len, fn) => { const i0 = Math.round(at * sr); for (let i = 0; i < len * sr && i0 + i < x.length; i++) x[i0 + i] += fn(i / sr); };
  pulsos.forEach(([at, spb], b) => {
    add(at, 0.2, (q) => 0.4 * Math.sin(2 * Math.PI * 60 * q) * Math.exp(-q * 18));
    for (const o of [0.5, 0.75]) add(at + o * spb, 0.06, (q) => 0.12 * rnd() * Math.exp(-q * 50));
    for (const o of [0, 0.5]) add(at + o * spb, 0.2, (q) => 0.12 * Math.min(1, q / 0.01) * Math.sin(2 * Math.PI * [440, 523, 587, 659][(b * 2 + o * 2) % 4] * q) * Math.exp(-q * 12));
  });
  const an = await analyze([x], sr);
  const bien = pulsos.filter(([at]) => an.beatTimes.some((v) => Math.abs(v - at) < 0.05)).length;
  assert.ok(bien > pulsos.length * 0.9, `pulsos bien: ${bien} de ${pulsos.length}`);
  const cuantas = [0, 1, 2].map((d) => { const c = buildChart(an, d); assert.deepEqual(validate(c), []); return c.notes.length; });
  assert.ok(cuantas[0] < cuantas[1] && cuantas[1] < cuantas[2], cuantas.join(' '));
});
