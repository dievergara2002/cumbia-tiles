// Audio: un mezclador con una pista por instrumento, cada una con su volumen.
// En el dúo, la pista de cada jugador se apaga cuando falla y vuelve cuando acierta.

let AC = null;
export function ctx() {
  if (!AC) {
    const C = window.AudioContext || window.webkitAudioContext;
    AC = new C({ latencyHint: 'interactive' });
  }
  if (AC.state === 'suspended') AC.resume().catch(() => {});
  return AC;
}

const bufCache = new Map();
// key = ruta fija del archivo (no el link firmado, que cambia cada hora). Con key, el MP3 queda
// guardado en el celular (Cache Storage) y no se vuelve a bajar: ahorra datos y la cuota de Supabase.
export async function loadBuffer(url, onProg, key) {
  const id = key || url;
  if (bufCache.has(id)) return bufCache.get(id);
  const cacheKey = key ? new Request(location.origin + '/__audio/' + encodeURIComponent(key)) : null;
  let store = null;
  try { store = key && 'caches' in window ? await caches.open('ct-audio-1') : null; } catch (e) { store = null; }
  const saved = store ? await store.match(cacheKey).catch(() => null) : null;
  if (saved) {
    const buf = await decode(await saved.arrayBuffer());
    bufCache.set(id, buf);
    return buf;
  }
  if (typeof url === 'function') url = await url();
  const res = await fetch(url);
  if (!res.ok) throw new Error('No se pudo bajar el audio (' + res.status + ')');
  const total = Number(res.headers.get('content-length')) || 0;
  let data;
  if (res.body && total && onProg) {
    const reader = res.body.getReader();
    const chunks = []; let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value); got += value.length; onProg(got / total);
    }
    data = new Uint8Array(got); let o = 0;
    for (const c of chunks) { data.set(c, o); o += c.length; }
    data = data.buffer;
  } else data = await res.arrayBuffer();
  if (store) store.put(cacheKey, new Response(data.slice(0), { headers: { 'Content-Type': 'audio/mpeg' } })).catch(() => {});
  const buf = await decode(data);
  bufCache.set(id, buf);
  return buf;
}

export function decode(data) {
  return new Promise((res, rej) => {
    const p = ctx().decodeAudioData(data.slice(0), res, rej);
    if (p && p.then) p.then(res, rej);
  });
}

// Copia solo el pedazo { a, b } (segundos), con entrada y salida suaves para que no suene un golpe
export function cutBuffer(buf, cut, fadeOut = 0.03) {
  if (!cut) return buf;
  const sr = buf.sampleRate, i0 = Math.max(0, Math.round(cut.a * sr)), i1 = Math.min(buf.length, Math.round(cut.b * sr));
  if (i1 - i0 < sr) return buf; // recorte inválido (por ejemplo, cambiaron el audio): suena completo
  const out = ctx().createBuffer(buf.numberOfChannels, i1 - i0, sr);
  const nIn = Math.round(0.02 * sr), nOut = Math.min(i1 - i0, Math.round(fadeOut * sr));
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c).slice(i0, i1);
    for (let i = 0; i < nIn; i++) d[i] *= i / nIn;
    for (let i = 0; i < nOut; i++) d[d.length - 1 - i] *= i / nOut;
    out.copyToChannel(d, c);
  }
  return out;
}

export const END_FADE = 0.5; // segundos que demora la música en apagarse al terminar un tema

export class Mixer {
  constructor() {
    this.ac = ctx();
    this.tracks = {};      // nombre → { buf, gain, src }
    this.master = this.ac.createGain();
    this.master.connect(this.ac.destination);
    this.t0 = 0; this.loop = false; this.duration = 0;
    this.lastCt = -1; this.lastPn = 0; this.lastT = -99; this.paused = false;
    this.offsetMs = 0; this.rate = 1;
    this.segs = [];        // cambios de velocidad: desde el segundo `s` del tema (a la hora `at`) va a `rate`
    this.old = [];         // pistas de vueltas ya programadas, para poder apagarlas
  }
  add(name, buf) {
    const gain = this.ac.createGain();
    gain.connect(this.master);
    this.tracks[name] = { buf, gain, src: null };
    this.duration = Math.max(this.duration, buf.duration);
  }
  // Empieza todas las pistas juntas en el tiempo del AudioContext `at`
  start(at, { loop = false } = {}) {
    this.loop = loop; this.t0 = at;
    for (const t of Object.values(this.tracks)) {
      const s = this.ac.createBufferSource();
      s.buffer = t.buf; s.loop = loop;
      if (loop) { s.loopStart = 0; s.loopEnd = this.duration; }
      // antes: s.connect(t.gain)
      s.connect(loop ? t.gain : this.#ending(t.gain, at + t.buf.duration)); s.start(at);
      t.src = s;
    }
    this.lastT = -99; this.lastCt = -1;
    this.segs = [{ s: 0, at, rate: 1 }]; this.old = []; this.rate = 1;
  }
  // Volumen que se apaga de a poco en el último medio segundo del tema (END_FADE). Va aparte del volumen de la
  // pista, que en el dúo se prende y se apaga con los errores.
  #ending(gain, end) {
    const g = this.ac.createGain();
    g.gain.setValueAtTime(1, Math.max(0, end - END_FADE));
    g.gain.linearRampToValueAtTime(0, Math.max(0, end));
    g.connect(gain);
    return g;
  }
  // Segundos reales que tarda un tramo en avanzar `d` segundos del tema, y al revés. Un tramo va a `rate`, o
  // sube de a poco hasta `to` durante `T` segundos reales.
  static #ahead(g, x) { const y = Math.min(x, g.T || 0); return g.rate * y + (g.T ? (g.to - g.rate) * y * y / (2 * g.T) : 0) + (x - y) * (g.T ? g.to : g.rate); }
  static #realFor(g, d) {
    if (!g.T || d <= 0) return d / g.rate;
    const all = (g.rate + g.to) / 2 * g.T, k = (g.to - g.rate) / g.T;
    if (d >= all) return g.T + (d - all) / g.to;
    return k ? (Math.sqrt(g.rate * g.rate + 2 * k * d) - g.rate) / k : d / g.rate;
  }
  // Programa otra vuelta del tema a velocidad `rate`. Con `to` y `len`, sube de a poco de `rate` a `to` mientras
  // avanzan `len` segundos del tema. `from` = segundo del tema en que cambia la velocidad;
  // la música parte `gap` segundos reales después. Devuelve en qué segundo del tema parte la vuelta.
  // Las fichas usan songTime(), así que se apuran igual que la música.
  lap(from, rate, gap = 0, to = rate, len = 0) {
    // antes: at = last.at + (from - last.s) / last.rate
    const last = this.segs[this.segs.length - 1], at = last.at + Mixer.#realFor(last, from - last.s), on = at + gap;
    this.segs.push({ s: from, at, rate });
    const up = { s: from + gap * rate, at: on, rate, to, T: to === rate ? 0 : 2 * len / (rate + to) };
    if (up.T) this.segs.push(up);
    const now = this.ac.currentTime;
    for (const t of Object.values(this.tracks)) {
      if (t.src) this.old.push({ src: t.src, gain: t.gain });
      const s = this.ac.createBufferSource(), gain = this.ac.createGain();
      s.buffer = t.buf; s.playbackRate.value = rate; // si sube de a poco, se programa más abajo
      s.connect(this.#ending(gain, on + Mixer.#realFor(up, t.buf.duration))); gain.connect(this.master); // antes: s.connect(gain)
      const slept = Math.max(0, now - on), late = Mixer.#ahead(up, slept); // antes: (now - on) * rate
      if (up.T > slept) {
        s.playbackRate.setValueAtTime(rate + (to - rate) * slept / up.T, Math.max(on, now));
        s.playbackRate.linearRampToValueAtTime(to, on + up.T);
      } else if (up.T) s.playbackRate.value = to;
      // si el celular estuvo dormido, entra donde va
      if (late < t.buf.duration) s.start(Math.max(on, now), late);
      t.src = late < t.buf.duration ? s : null; t.gain = gain;
    }
    if (gap) this.old.splice(0).forEach((o) => this.#fade(o, END_FADE));
    return from + gap * rate;
  }
  #fade(o, fade) {
    const now = this.ac.currentTime;
    try { o.gain.gain.setValueAtTime(o.gain.gain.value, now); o.gain.gain.linearRampToValueAtTime(0, now + fade); o.src.stop(now + fade + 0.05); } catch (e) { /* ya estaba detenida */ }
  }
  // Prende o apaga un instrumento con una rampa corta (sin clics)
  set(name, on) {
    const t = this.tracks[name];
    if (!t) return;
    t.gain.gain.cancelScheduledValues(this.ac.currentTime);
    t.gain.gain.setTargetAtTime(on ? 1 : 0, this.ac.currentTime, 0.012);
  }
  // antes: (this.ac.outputLatency || 0) + ...  Algunos celulares informan a veces un atraso absurdo (varios
  // segundos) y las fichas no bajaban nunca: sobre 1 s no se le cree (el Bluetooth más lento anda por 0,5).
  latency() {
    const ok = (x) => (x > 0 && x < 1 ? x : 0);
    return ok(this.ac.outputLatency) + ok(this.ac.baseLatency) + this.offsetMs / 1000;
  }
  // Segundos del tema que se están escuchando ahora (suavizado, nunca retrocede)
  songTime() {
    if (this.paused) return this.lastT;
    const ct = this.ac.currentTime, pn = performance.now();
    if (ct !== this.lastCt) { this.lastCt = ct; this.lastPn = pn; }
    // antes: const t = ct + ... - this.t0 - this.latency();  (una sola velocidad)
    const u = ct + Math.min(0.1, (pn - this.lastPn) / 1000) - this.latency();
    let g = this.segs[0] || { s: 0, at: this.t0, rate: 1 };
    for (const x of this.segs) if (x.at <= u) g = x;
    const t = g.s + (u > g.at ? Mixer.#ahead(g, u - g.at) : (u - g.at) * g.rate);
    this.rate = g.T ? g.rate + (g.to - g.rate) * Math.min(1, Math.max(0, u - g.at) / g.T) : g.rate; // velocidad de la música ahora
    this.lastT = Math.max(this.lastT, t);
    return this.lastT;
  }
  pause() { this.paused = true; return this.ac.suspend().catch(() => {}); }
  resume() { return this.ac.resume().then(() => { this.lastCt = -1; this.paused = false; }); }
  stop(fade = 0) {
    const now = this.ac.currentTime;
    for (const t of Object.values(this.tracks)) {
      if (!t.src) continue;
      try {
        if (fade) { t.gain.gain.setValueAtTime(t.gain.gain.value, now); t.gain.gain.linearRampToValueAtTime(0, now + fade); t.src.stop(now + fade + 0.05); }
        else t.src.stop();
      } catch (e) { /* ya estaba detenida */ }
      t.src = null;
    }
    this.old.splice(0).forEach((o) => this.#fade(o, fade));
    if (this.ac.state === 'suspended') this.ac.resume().catch(() => {});
    this.paused = false;
  }
}
