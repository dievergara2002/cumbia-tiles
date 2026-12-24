// =====================================================================
// Salas online con Supabase Realtime (canales privados: solo invitados).
//
// Mensajes (broadcast):
//   setup  {mode, songId, diff, lives}    anfitrión → invitado
//   ping   {from, t0} / pong {to, t0, th} sincronizar relojes
//   start  {at, match}                    hora de partida en el reloj del anfitrión (ms) e id para los registros
//   state  {score, errors, combo, alive}  4 veces por segundo
//   gate   {inst, on}                     dúo: mi instrumento suena o no
//   react  {txt}                          reacciones
//   dead   {t}                            versus y dúo: perdí (t = segundo del tema, solo dúo)
//   bye    {}                             me fui
// Presencia: {nick, inst, ready, host}
// =====================================================================
import { sb } from './supa.js';

const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
export const newCode = () => Array.from({ length: 4 }, () => ALPHA[Math.floor(Math.random() * ALPHA.length)]).join('');
const nowMs = () => performance.timeOrigin + performance.now();
const EVENTS = ['setup', 'ping', 'pong', 'start', 'state', 'gate', 'react', 'dead', 'bye'];

export class Room {
  constructor(code, me, isHost) {
    this.code = code.toUpperCase();
    this.me = me;               // { id, nick }
    this.isHost = isHost;
    this.offset = 0;            // reloj del anfitrión − mi reloj (ms)
    this.handlers = {};
    this.meta = { nick: me.nick, inst: null, ready: false, host: isHost };
    this.ch = null;
  }

  on(ev, fn) { (this.handlers[ev] ||= []).push(fn); return this; }
  emit(ev, data) { for (const fn of this.handlers[ev] || []) fn(data); }

  async join() {
    await sb.realtime.setAuth();
    this.ch = sb.channel('sala-' + this.code, {
      config: { private: true, broadcast: { self: false }, presence: { key: this.me.id } },
    });
    this.ch.on('presence', { event: 'sync' }, () => this.emit('peers', this.peers()));
    for (const ev of EVENTS) this.ch.on('broadcast', { event: ev }, ({ payload }) => this.#handle(ev, payload));
    await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('La sala no responde')), 10000);
      this.ch.subscribe((status) => {
        if (status === 'SUBSCRIBED') { clearTimeout(t); res(); }
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') { clearTimeout(t); rej(new Error('No se pudo entrar a la sala')); }
      });
    });
    await this.ch.track(this.meta);
  }

  peers() {
    const st = this.ch?.presenceState() || {};
    return Object.entries(st).map(([id, metas]) => ({ id, ...metas[metas.length - 1] }));
  }
  other() { return this.peers().find((p) => p.id !== this.me.id) || null; }

  async setMeta(patch) { Object.assign(this.meta, patch); await this.ch.track(this.meta); }
  send(event, payload = {}) { return this.ch?.send({ type: 'broadcast', event, payload }); }

  #handle(ev, payload) {
    if (ev === 'ping' && this.isHost) { this.send('pong', { to: payload.from, t0: payload.t0, th: nowMs() }); return; }
    if (ev === 'pong') { if (payload.to === this.me.id && this.pong) this.pong(payload); return; }
    this.emit(ev, payload);
  }

  // Estima la diferencia de reloj con el anfitrión. Usa la medición con menor ida y vuelta.
  async syncClock(samples = 7) {
    if (this.isHost) { this.offset = 0; return 0; }
    let best = null;
    for (let i = 0; i < samples; i++) {
      const r = await new Promise((res) => {
        const t0 = nowMs();
        const to = setTimeout(() => { this.pong = null; res(null); }, 1500);
        this.pong = (p) => { if (p.t0 !== t0) return; clearTimeout(to); this.pong = null; const t1 = nowMs(); res({ rtt: t1 - t0, off: p.th - (t0 + t1) / 2 }); };
        this.send('ping', { from: this.me.id, t0 });
      });
      if (r && (!best || r.rtt < best.rtt)) best = r;
      await new Promise((res) => setTimeout(res, 120));
    }
    if (!best) throw new Error('No se pudo sincronizar con el anfitrión');
    this.offset = best.off; this.rtt = best.rtt;
    return best.rtt;
  }

  hostNow() { return nowMs() + this.offset; }
  // Convierte una hora del anfitrión (ms) a segundos del AudioContext local
  toCtxTime(hostMs, ac) { return ac.currentTime + (hostMs - this.hostNow()) / 1000; }

  async leave() {
    try { await this.send('bye'); } catch (e) { /* ya estaba cerrada */ }
    if (this.ch) await sb.removeChannel(this.ch);
    this.ch = null;
  }
}
