// Utilidades de pantalla
export const $ = (id) => document.getElementById(id);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fmt = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');

export function show(id) {
  for (const el of document.querySelectorAll('.screen')) el.classList.toggle('hide', el.id !== id);
}

export function busy(title, frac = 0, note = '') {
  $('busy').classList.remove('hide');
  $('busyT').textContent = title;
  $('busyB').style.width = Math.round(frac * 100) + '%';
  $('busyN').textContent = note;
}
export const unbusy = () => $('busy').classList.add('hide');

let toastTimer = 0;
export function toast(msg, ms = 2600) {
  const t = $('toast');
  t.textContent = msg; t.classList.remove('hide');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hide'), ms);
}

// Ajustes guardados en este celular
const KEY = 'ct_set';
export const settings = Object.assign(
  { diff: 1, lives: 3, offsetMs: 0, n1: 'Cumbiero 1', n2: 'Cumbiero 2', inst: 'teclado' },
  (() => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { return {}; } })(),
);
export function saveSettings() { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch (e) { /* sin almacenamiento */ } }
