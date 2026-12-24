// =====================================================================
// Quién tiene el juego abierto ahora, e invitaciones a un dúo.
// Un solo canal privado de Supabase Realtime para todos los invitados.
// Presencia: {nick, busy}
// Mensajes: invite {to, from, nick, code, title} · answer {to, nick, ok, busy} · cancel {to, from}
// =====================================================================
import { sb } from './supa.js';

let ch = null, me = null, meta = null, on = {};

export function people() {
  const st = ch?.presenceState() || {};
  return Object.entries(st).filter(([id]) => id !== me?.id).map(([id, m]) => ({ id, ...m[m.length - 1] }))
    .sort((a, b) => a.nick.localeCompare(b.nick));
}

export async function goOnline(who, handlers) {
  if (ch && me?.id === who.id && me.nick === who.nick) return;
  await goOffline();
  me = who; on = handlers; meta = { nick: who.nick, busy: false };
  await connect();
}

async function connect() {
  await sb.realtime.setAuth();
  const mine = ch = sb.channel('en-linea', { config: { private: true, broadcast: { self: false }, presence: { key: me.id } } });
  ch.on('presence', { event: 'sync' }, () => { if (ch === mine) on.people?.(people()); });
  for (const ev of ['invite', 'answer', 'cancel']) ch.on('broadcast', { event: ev }, ({ payload }) => { if (payload.to === me?.id) on[ev]?.(payload); });
  // se llama también cuando el celular recupera la conexión
  ch.subscribe((s) => { if (s === 'SUBSCRIBED' && ch === mine && !document.hidden) mine.track(meta); });
}

export async function goOffline() {
  const old = ch; ch = null; me = null;
  if (old) await sb.removeChannel(old).catch(() => {});
}

export function setBusy(busy) {
  if (!meta || meta.busy === busy) return;
  meta.busy = busy;
  if (ch?.state === 'joined' && !document.hidden) ch.track(meta);
}

export const tell = (event, payload) => ch?.send({ type: 'broadcast', event, payload });

// Con el juego en segundo plano no aparece como online
document.addEventListener('visibilitychange', async () => {
  if (!ch) return;
  if (document.hidden) { if (ch.state === 'joined') ch.untrack(); return; }
  if (ch.state === 'joined') { ch.track(meta); return; }
  const old = ch; ch = null;
  await sb.removeChannel(old).catch(() => {});
  if (me && !ch) connect().catch(() => {});
});
