import '../src/styles.css';
import { playVersus, playDuo } from '../src/play.js';
import { analyzeBuffer, buildChart } from '../src/autochart.js';

const q = new URLSearchParams(location.search);
const role = q.get('role'), mode = q.get('mode'), at = +q.get('at');

class FakeRoom {
  constructor(id, nick, isHost) {
    this.me = { id, nick }; this.isHost = isHost; this.handlers = {}; this.meta = { nick, inst: null }; this.peer = null;
    this.bc = new BroadcastChannel('ct-test');
    this.bc.onmessage = (e) => {
      const { ev, payload, from, meta } = e.data;
      if (from === id) return;
      if (ev === '__meta') { const had = this.peer; this.peer = meta; if (!had) this.announce(); return; }
      (this.handlers[ev] || []).forEach((f) => f(payload));
    };
  }
  on(ev, fn) { (this.handlers[ev] ||= []).push(fn); return this; }
  send(ev, payload = {}) { this.bc.postMessage({ ev, payload, from: this.me.id }); }
  announce() { this.bc.postMessage({ ev: '__meta', meta: { id: this.me.id, ...this.meta }, from: this.me.id }); }
  other() { return this.peer; }
  toCtxTime(hostMs, ac) { return ac.currentTime + (hostMs - (performance.timeOrigin + performance.now())) / 1000; }
}

// Audio sintético: 100 BPM; "teclado" = clics agudos en corcheas, "percusion" = bombo en negras
async function synth() {
  const sr = 44100, dur = 40;
  const make = async (fn) => { const oc = new OfflineAudioContext(1, sr * dur, sr); fn(oc); return oc.startRendering(); };
  const click = (oc, t, f, len) => { const o = oc.createOscillator(), g = oc.createGain(); o.frequency.value = f; g.gain.setValueAtTime(0.8, t); g.gain.exponentialRampToValueAtTime(0.001, t + len); o.connect(g); g.connect(oc.destination); o.start(t); o.stop(t + len + 0.02); };
  const teclado = await make((oc) => { for (let t = 1; t < dur - 1; t += 0.3) click(oc, t, 880, 0.08); });
  const percusion = await make((oc) => { for (let t = 1; t < dur - 1; t += 0.6) click(oc, t, 70, 0.15); });
  const mix = await make((oc) => { for (let t = 1; t < dur - 1; t += 0.3) click(oc, t, 880, 0.08); for (let t = 1; t < dur - 1; t += 0.6) click(oc, t, 70, 0.15); });
  return { mix, teclado, percusion };
}

const st = document.getElementById('st');
const bufs = await synth();
const song = { id: 'test', title: 'Prueba', stems: { teclado: 'x', percusion: 'x' }, local: bufs };
const room = new FakeRoom(role, role === 'host' ? 'Diego' : 'Pancho', role === 'host');
room.meta.inst = role === 'host' ? 'teclado' : 'percusion';
room.announce();
st.textContent = 'Listo, esperando la hora de partida';
const me = { nickname: room.me.nick, user: { id: role } };
if (mode === 'versus') {
  const an = await analyzeBuffer(bufs.mix);
  const charts = [0, 1, 2].map((d) => buildChart(an, d));
  window.__charts = charts;
  await playVersus({ room, song, charts, startAt: at, me, onExit: () => {} });
} else {
  const inst = room.meta.inst;
  const an = await analyzeBuffer(bufs[inst]);
  const chart = buildChart(an, 1, inst);
  await playDuo({ room, song, myInst: inst, partnerInst: role === 'host' ? 'percusion' : 'teclado', chart, chartId: null, diff: 1, startAt: at, me, onExit: () => {} });
}
window.__ready = true;
