// =====================================================================
// Motor del juego: dibuja los carriles, recibe los toques y juzga.
// No sabe de audio ni de internet: recibe un reloj (segundos del tema)
// y avisa lo que pasa con onEvent.
//
// Reglas (como Piano Tiles 2):
//  - Siempre hay que tocar primero la ficha más baja. En un acorde, las
//    dos fichas cuentan como la más baja y se tocan juntas.
//  - Tocar en vacío, tocar fuera de orden o dejar pasar una ficha = error.
//  - Las fichas largas se mantienen apretadas hasta el final. Los puntos van subiendo mientras se aprieta,
//    llegan al máximo justo cuando termina la ficha y ahí se detienen. Si sueltas antes, te quedas con lo juntado.
// =====================================================================
import { COL, LANES, TILE_H, HIT_Y } from './config.js';
import { rowGap } from './chart.js';

const FONT = 'Bungee, Impact, sans-serif';
const CHORD = 0.04; // fichas a menos de 40 ms se consideran del mismo acorde

export class Game {
  /**
   * opts: {
   *   players: [{ name, color, rot }], notes: [{t, lane, dur}],
   *   clock: () => segundos, look, lives, endT, beats,
   *   speedAt: (t) => multiplicador, shown: (t) => velocidad que se muestra (si no viene, speedAt), onEvent: (e) => {}, onEnd: (game) => {},
   *   overlay: (cx, W, H, now) => {}, showLives: true,
   *   endOnDeath: false  // true = cuando un jugador se queda sin vidas se acaba para todos
   * }
   */
  constructor(cv, opts) {
    this.cv = cv; this.cx = cv.getContext('2d');
    this.o = Object.assign({ look: 1.0, lives: 3, endT: Infinity, beats: [],
      speedAt: () => 1, onEvent: () => {}, onEnd: () => {}, overlay: null }, opts);
    this.players = this.o.players.map((p) => this.#player(p));
    this.addNotes(this.o.notes);
    this.now = -9; this.on = false; this.paused = false; this.bi = 0; this.endAt = 0; this.raf = 0;
    this.over = false; // alguien perdió y la partida quedó congelada (endOnDeath)
    this.W = 0; this.H = 0; this.DPR = 1;
    this.down = (e) => this.#pointerDown(e);
    this.up = (e) => this.#release(e.pointerId);
    this.resize = () => this.#layout();
  }

  #player(p) {
    return { name: p.name || '', color: p.color || COL.pink, rot: !!p.rot, notes: [],
      score: 0, combo: 0, maxCombo: 0, lives: this.o.lives, errors: 0, alive: true, deadAt: 0,
      cnt: { p: 0, g: 0, ok: 0, m: 0 }, first: 0, resolved: 0,
      // antes: fill(-9); si la espera pasaba de 9 s, la pantalla quedaba roja y no se podía tocar
      flash: new Array(LANES).fill(-1e9), lastHit: new Array(LANES).fill(-1e9),
      holds: new Map(), pops: [], redTap: null, r: null };
  }

  // Agrega fichas (por ejemplo, la siguiente vuelta del versus). Deben venir después de las actuales.
  addNotes(list) {
    // gap = segundos que "mide" cada ficha: la fila completa, o menos si viene otra pronto en el mismo carril
    const row = rowGap(list), next = new Array(LANES).fill(Infinity), gaps = [], rooms = [];
    for (let i = list.length - 1; i >= 0; i--) {
      const n = list[i];
      gaps[i] = Math.max(0.05, Math.min(row, next[n.lane] - n.t - (n.dur || 0)));
      rooms[i] = next[n.lane] - n.t; // segundos hasta la ficha que sigue en el mismo carril
      next[n.lane] = n.t;
    }
    for (const p of this.players) {
      // for (const n of list) p.notes.push({ t: n.t, lane: n.lane, dur: n.dur || 0, st: 0, hitAt: 0, held: 0 });
      for (const [i, n] of list.entries()) p.notes.push({ t: n.t, lane: n.lane, dur: n.dur || 0, st: 0, hitAt: 0, held: 0, gap: gaps[i], room: rooms[i], paid: 0, pts: 0 });
    }
  }

  start() {
    this.cv.addEventListener('pointerdown', this.down, { passive: false });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) this.cv.addEventListener(ev, this.up);
    addEventListener('resize', this.resize);
    this.cv.oncontextmenu = (e) => e.preventDefault();
    this.#layout();
    this.on = true;
    const loop = () => {
      if (!this.on) return;
      this.now = this.o.clock();
      if (!this.paused) this.#update();
      if (this.on) { this.#draw(); this.raf = requestAnimationFrame(loop); }
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    this.on = false;
    cancelAnimationFrame(this.raf);
    this.cv.removeEventListener('pointerdown', this.down);
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) this.cv.removeEventListener(ev, this.up);
    removeEventListener('resize', this.resize);
  }

  // Termina la partida desde afuera (por ejemplo, perdió el rival online)
  finish() {
    if (!this.on) return;
    this.stop();
    this.o.onEnd(this);
  }

  // ---------- reglas ----------
  #speed(p) { return p.r.base * this.o.speedAt(this.now); }
  // Se puede tocar hasta que media ficha salió por abajo. Antes: (p.r.h - p.r.hitY) / velocidad + 0.06
  #late(p) { return (p.r.h - p.r.hitY + p.r.tileH / 2) / this.#speed(p); }
  // Alto de una ficha: hasta 1/4 de pantalla; si el tema va más rápido, justo lo que cabe entre fila y fila
  // El inicio de una larga mide siempre lo mismo (pedido de Diego). Antes se achicaba igual que un toque, y si venía
  // otra ficha en su carril justo al soltarla quedaba una rayita difícil de apretar.
  // antes: return Math.max(22, Math.min(p.r.tileH, sp * n.gap));
  #tileH(p, n, sp) { return n.dur > 0 ? p.r.tileH : Math.max(22, Math.min(p.r.tileH, sp * n.gap)); }
  #early(p) { return Math.min(0.5, (p.r.hitY / this.#speed(p)) * 0.45); }
  #mult(p) { return 1 + Math.min(p.combo, 100) / 50; }
  #pop(p, txt, lane, col) { p.pops.push({ txt, lane, at: this.now, col }); if (p.pops.length > 8) p.pops.shift(); }

  #die(p) {
    p.alive = false; p.deadAt = this.now;
    for (const n of p.holds.values()) n.held = Math.max(n.held, 0.01);
    p.holds.clear();
    this.o.onEvent({ type: 'dead', p });
  }

  #miss(p, lane, note, y) {
    p.combo = 0; p.cnt.m++; p.errors++; p.flash[lane] = this.now;
    if (note) { note.st = 2; p.resolved++; } else p.redTap = { lane, y, at: this.now };
    try { navigator.vibrate?.(60); } catch (e) { /* sin vibración */ }
    this.o.onEvent({ type: 'miss', p, lane, note });
    p.lives--;
    if (p.lives <= 0) this.#die(p);
  }

  #tap(p, lane, ly, pid) {
    if (!p.alive || this.over) return;
    const now = this.now, early = this.#early(p), late = this.#late(p);
    let target = null, soon = false, low = null;
    for (let i = p.first; i < p.notes.length; i++) {
      const n = p.notes[i];
      if (n.t - now > early + 0.3) break;
      if (n.st !== 0) continue;
      if (!low && now - n.t <= late) low = n;
      if (n.lane !== lane) continue;
      if (n.t - now > early) { soon = true; break; }
      if (now - n.t <= late) { target = n; break; }
    }
    if (!target) {
      // toques que no castigamos: la ficha todavía viene lejos, doble toque, o antes de empezar
      if (soon || now - p.lastHit[lane] < 0.22 || (now < 0.05 && p.notes[0] && p.notes[0].t - now > early)) return;
      this.#miss(p, lane, null, ly); return;
    }
    if (low && target.t - low.t > CHORD) {
      this.#pop(p, '¡EN ORDEN!', lane, COL.red);
      this.#miss(p, lane, null, ly); return;
    }
    const err = Math.abs(now - target.t);
    let base, txt;
    if (err < 0.06) { base = 3; txt = '¡PERFECTO!'; p.cnt.p++; }
    else if (err < 0.12) { base = 2; txt = '¡BIEN!'; p.cnt.g++; }
    else { base = 1; txt = 'OK'; p.cnt.ok++; }
    p.combo++; p.maxCombo = Math.max(p.maxCombo, p.combo);
    p.score += Math.round(base * 10 * this.#mult(p));
    target.st = 1; target.hitAt = now; p.lastHit[lane] = now;
    if (target.dur > 0) p.holds.set(pid, target); else p.resolved++;
    this.#pop(p, txt, lane, base === 3 ? COL.yel : '#fff');
    this.o.onEvent({ type: 'hit', p, lane, note: target, judge: base });
  }

  // Suma los puntos de una ficha larga hasta donde va (prog de 0 a 1). Cada pedazo vale según el combo de ese momento.
  #payHold(p, n, prog) {
    const before = Math.round(n.pts);
    n.pts += n.dur * 25 * Math.max(0, prog - n.paid) * this.#mult(p);
    n.paid = Math.max(n.paid, prog);
    p.score += Math.round(n.pts) - before;
  }

  #endHold(p, n, prog) {
    n.held = Math.max(0.01, prog); p.resolved++;
    // p.score += Math.round(n.dur * 25 * prog * this.#mult(p));  (antes se pagaba todo junto al soltar)
    this.#payHold(p, n, prog);
    const got = '+' + Math.round(n.pts);
    this.#pop(p, prog >= 1 ? '¡AGUANTE! ' + got : got, n.lane, prog >= 1 ? COL.yel : '#fff');
    this.o.onEvent({ type: 'holdEnd', p, note: n, prog });
  }

  #release(pid) {
    if (!this.on || this.over) return;
    for (const p of this.players) {
      const n = p.holds.get(pid);
      if (!n) continue;
      p.holds.delete(pid);
      const prog = Math.min(1, Math.max(0, (this.now - n.t) / n.dur));
      // this.#endHold(p, n, prog >= 0.9 ? 1 : prog);  (antes soltar al 90 % valía como completa)
      this.#endHold(p, n, prog);
    }
  }

  #pointerDown(e) {
    e.preventDefault();
    if (!this.on || this.paused) return;
    const p = this.players.find((q) => { const r = q.r; return e.clientX >= r.x && e.clientX < r.x + r.w && e.clientY >= r.y && e.clientY < r.y + r.h; });
    if (!p) return;
    const r = p.r; let lx = e.clientX - r.x, ly = e.clientY - r.y;
    if (p.rot) { lx = r.w - lx; ly = r.h - ly; }
    try { this.cv.setPointerCapture(e.pointerId); } catch (err) { /* algunos navegadores no lo permiten */ }
    this.#tap(p, Math.max(0, Math.min(LANES - 1, Math.floor(lx / (r.w / LANES)))), ly, e.pointerId);
  }

  #update() {
    const now = this.now;
    for (const p of this.players) {
      if (!p.alive || this.over) continue;
      for (const [pid, n] of p.holds) {
        if (now >= n.t + n.dur) { p.holds.delete(pid); this.#endHold(p, n, 1); }
        else this.#payHold(p, n, Math.max(0, (now - n.t) / n.dur));
      }
      const late = this.#late(p);
      for (let i = p.first; i < p.notes.length; i++) {
        const n = p.notes[i];
        if (n.t > now) break;
        if (n.st === 0 && now - n.t > late) { this.#miss(p, n.lane, n); if (!p.alive) break; }
      }
      while (p.first < p.notes.length) {
        const n = p.notes[p.first];
        const active = n.dur && n.st === 1 && !n.held;
        if (n.st !== 0 && !active && now - (n.t + n.dur) > 1.2) p.first++; else break;
      }
    }
    while (this.bi < this.o.beats.length - 1 && this.o.beats[this.bi + 1] <= now) this.bi++;
    const alive = this.players.filter((p) => p.alive);
    // se revisa después de todos los jugadores: si caen los dos en el mismo instante, ninguno sale favorecido
    if (this.o.endOnDeath && alive.length < this.players.length) this.over = true;
    if (!this.endAt) {
      // antes: if (!alive.length) ...  (el otro seguía jugando)
      if (!alive.length || this.over) this.endAt = now + 1.3;
      else if (now >= this.o.endT) this.endAt = now;
    } else if (now >= this.endAt) this.finish();
  }

  // ---------- dibujo ----------
  #layout() {
    this.DPR = Math.min(window.devicePixelRatio || 1, 2.5);
    this.W = innerWidth; this.H = innerHeight;
    this.cv.width = Math.round(this.W * this.DPR); this.cv.height = Math.round(this.H * this.DPR);
    const two = this.players.length === 2, W = this.W, H = this.H;
    this.players.forEach((p, i) => {
      const r = two ? { x: 0, y: i === 0 ? 0 : H / 2 + 2, w: W, h: H / 2 - 2 } : { x: 0, y: 0, w: W, h: H };
      // r.hitY = r.h * 0.8; r.base = r.hitY / this.o.look;
      // r.tileH = Math.max(26, Math.min(r.h * 0.2, r.base * this.o.minGap * 0.9));
      r.hitY = r.h * HIT_Y; r.base = r.hitY / this.o.look;
      r.tileH = r.h * TILE_H;
      p.r = r;
    });
  }

  #rrect(x, y, w, h, r) {
    const c = this.cx; r = Math.min(r, h / 2, w / 2);
    c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }
  #heart(x, y, s) {
    const c = this.cx; c.beginPath(); c.moveTo(x, y + s * 0.3);
    c.bezierCurveTo(x, y, x - s * 0.5, y, x - s * 0.5, y + s * 0.3);
    c.bezierCurveTo(x - s * 0.5, y + s * 0.6, x, y + s * 0.75, x, y + s);
    c.bezierCurveTo(x, y + s * 0.75, x + s * 0.5, y + s * 0.6, x + s * 0.5, y + s * 0.3);
    c.bezierCurveTo(x + s * 0.5, y, x, y, x, y + s * 0.3); c.fill();
  }
  #text(t, x, y, size, fill, stroke = true) {
    const c = this.cx; c.font = `${size}px ${FONT}`;
    if (stroke) { c.lineJoin = 'round'; c.lineWidth = Math.max(3, size / 8); c.strokeStyle = COL.bg; c.strokeText(t, x, y); }
    c.fillStyle = fill; c.fillText(t, x, y);
  }

  #drawPlayer(p) {
    const c = this.cx, r = p.r, w = r.w, h = r.h, lw = w / LANES, now = this.now, sp = this.#speed(p);
    const beatT = this.o.beats[this.bi] ?? -9;
    const pulse = now >= beatT ? Math.max(0, 1 - (now - beatT) / 0.28) : 0;
    c.fillStyle = COL.lane; c.fillRect(0, 0, w, h);
    if (pulse > 0) { c.globalAlpha = 0.07 * pulse; c.fillStyle = p.color; c.fillRect(0, 0, w, h); c.globalAlpha = 1; }
    c.fillStyle = 'rgba(255,255,255,.07)';
    for (let i = 1; i < LANES; i++) c.fillRect(i * lw - 0.5, 0, 1, h);
    for (let l = 0; l < LANES; l++) {
      const a = 1 - (now - p.flash[l]) / 0.4;
      if (a > 0) { c.globalAlpha = 0.28 * a; c.fillStyle = COL.red; c.fillRect(l * lw, 0, lw, h); c.globalAlpha = 1; }
    }
    c.globalAlpha = 0.25 + 0.35 * pulse; c.fillStyle = p.color; c.fillRect(0, r.hitY, w, 2); c.globalAlpha = 1;

    for (let i = p.first; i < p.notes.length; i++) {
      const n = p.notes[i], yB = r.hitY - (n.t - now) * sp;
      if (yB < -2) break;
      const th = this.#tileH(p, n, sp), top = yB - (n.dur > 0 ? Math.max(th, Math.min(th + n.dur * sp, n.room * sp)) : th); // la cola llega hasta la ficha que sigue. Antes: yB - th - n.dur * sp
      if (top > h) continue;
      const x = n.lane * lw + 1, tw = lw - 2; // antes: + 2 y - 4
      if (n.dur > 0) {
        c.globalAlpha = n.st === 2 ? 0.5 : 1;
        c.fillStyle = n.st === 2 ? COL.red : 'rgba(255,255,255,.11)';
        this.#rrect(x, top, tw, yB - top, 7); c.fill();
        if (n.st === 0 || (n.st === 1 && !n.held)) {
          c.fillStyle = p.color; c.globalAlpha = 0.55; c.fillRect(x + tw / 2 - 3, top + 6, 6, Math.max(0, yB - top - th - 6)); c.globalAlpha = 1;
          const fillTop = n.st === 1 ? Math.max(top, Math.min(yB - th, r.hitY - th)) : yB - th;
          c.fillStyle = p.color; this.#rrect(x, fillTop, tw, yB - fillTop, 7); c.fill();
          if (n.st === 1) { c.fillStyle = 'rgba(255,255,255,.35)'; this.#rrect(x, fillTop, tw, Math.min(th, yB - fillTop), 7); c.fill(); }
          if (n.st === 1 && n.pts >= 1) { c.textAlign = 'center'; c.textBaseline = 'middle'; this.#text('+' + Math.round(n.pts), x + tw / 2, fillTop - 14, Math.min(20, lw * 0.22), COL.yel); }
        }
        c.globalAlpha = 1;
        continue;
      }
      if (n.st === 0) {
        c.fillStyle = p.color; this.#rrect(x, yB - th, tw, th - 1, 3); c.fill();
        // borde de abajo, para distinguir fichas pegadas. Antes: 28 % del alto
        c.fillStyle = 'rgba(22,8,34,.28)'; c.fillRect(x, yB - 7, tw, 6);
        if (i === 0) { c.textAlign = 'center'; c.textBaseline = 'middle'; this.#text('DALE', x + tw / 2, yB - th / 2, Math.min(20, lw * 0.22), COL.bg, false); }
      } else if (n.st === 1) {
        // const a = Math.max(0, 1 - (now - n.hitAt) / 0.25);  y  rgba(255,255,255, 0.1 + 0.6 * a)
        const a = Math.max(0, 1 - (now - n.hitAt) / 0.14); // al tocarla queda translúcida al tiro
        c.fillStyle = `rgba(255,255,255,${0.12 + 0.5 * a})`; this.#rrect(x, yB - th, tw, th - 1, 3); c.fill();
      } else {
        c.fillStyle = Math.floor(now * 8) % 2 ? COL.red : '#7a1020'; this.#rrect(x, yB - th, tw, th, 7); c.fill();
      }
    }
    if (p.redTap) {
      const a = p.alive ? 1 - (now - p.redTap.at) / 0.45 : 1;
      if (a > 0) { c.globalAlpha = a; c.fillStyle = COL.red; this.#rrect(p.redTap.lane * lw + 1, p.redTap.y - r.tileH / 2, lw - 2, r.tileH, 3); c.fill(); c.globalAlpha = 1; }
    }
    c.textAlign = 'center'; c.textBaseline = 'middle';
    for (const q of p.pops) {
      const a = 1 - (now - q.at) / 0.55;
      if (a <= 0) continue;
      c.globalAlpha = a; this.#text(q.txt, q.lane * lw + lw / 2, r.hitY - r.tileH - 14 - (1 - a) * 24, Math.min(18, lw * 0.2), q.col);
    }
    c.globalAlpha = 1;

    // marcador
    const big = Math.min(44, w * 0.11);
    this.#text(String(p.score), w / 2, big * 1.05, big, '#fff');
    if (p.combo >= 5) this.#text('x' + p.combo + ' COMBO', w / 2, big * 1.05 + big * 0.7, 15, p.color);
    if (this.o.showLives === false) { /* dúo: sin vidas */ }
    else if (this.o.lives <= 5) {
      for (let k = 0; k < this.o.lives; k++) { c.fillStyle = k < p.lives ? COL.red : 'rgba(255,255,255,.2)'; this.#heart(20 + k * 24, 26, 18); }
    } else {
      c.textAlign = 'left'; this.#text(`ERRORES ${p.errors}/${this.o.lives}`, 12, 32, 14, p.errors >= this.o.lives - 2 ? COL.red : '#fff'); c.textAlign = 'center';
    }
    if (p.name) { c.textAlign = 'left'; this.#text(p.name.toUpperCase(), 12, 58, 13, p.color); c.textAlign = 'center'; }
    const sm = (this.o.shown || this.o.speedAt)(now); // antes: this.o.speedAt(now)
    if (sm >= 1.005) { c.textAlign = 'right'; this.#text('x' + sm.toFixed(2), w - 64, 32, 14, COL.cyan); c.textAlign = 'center'; }
    if (now < 0 && now > -1.2 && p.alive) { c.globalAlpha = Math.min(1, -now); this.#text('¡PREPÁRATE!', w / 2, h * 0.45, big * 0.9, COL.yel); c.globalAlpha = 1; }
    if (!p.alive) {
      c.fillStyle = 'rgba(22,8,34,.62)'; c.fillRect(0, 0, w, h);
      this.#text(this.players.length > 1 ? 'ELIMINADO' : '¡TE CAÍSTE!', w / 2, h * 0.45, big, COL.red);
    } else if (this.over) this.#text('¡GANASTE!', w / 2, h * 0.45, big, COL.yel);
  }

  #draw() {
    const c = this.cx;
    c.setTransform(this.DPR, 0, 0, this.DPR, 0, 0);
    c.fillStyle = COL.bg; c.fillRect(0, 0, this.W, this.H);
    for (const p of this.players) {
      const r = p.r; c.save();
      if (p.rot) { c.translate(r.x + r.w, r.y + r.h); c.rotate(Math.PI); } else c.translate(r.x, r.y);
      c.beginPath(); c.rect(0, 0, r.w, r.h); c.clip();
      this.#drawPlayer(p); c.restore();
    }
    if (this.players.length > 1) { c.fillStyle = COL.yel; c.fillRect(0, this.H / 2 - 2, this.W, 4); }
    if (this.o.overlay) { c.save(); this.o.overlay(c, this.W, this.H, this.now); c.restore(); }
  }

  // Estrellas como Piano Tiles: 3 si llegas al final, si no según cuánto avanzaste
  // done = completó al menos una vuelta
  static stars(p, done = false) {
    if (p.alive || done) return 3;
    const f = p.resolved / (p.notes.length || 1);
    return f >= 2 / 3 ? 2 : f >= 1 / 3 ? 1 : 0;
  }
}
