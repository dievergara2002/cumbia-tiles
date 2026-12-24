// Ajustes generales del juego. Cambia aquí y publica una versión nueva.
export const SUPABASE_URL = import.meta.env?.VITE_SUPABASE_URL || '';
export const SUPABASE_ANON_KEY = import.meta.env?.VITE_SUPABASE_ANON_KEY || '';
export const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev';

export const LANES = 4;
export const DIFFS = ['Tranqui', 'Movida', 'Ultra villera'];
export const KINDS = {
  solo: 'Tema completo',
  teclado: 'Teclado',
  percusion: 'Percusión',
  bajo: 'Bajo',
  guiro: 'Güiro',
};
export const INSTRUMENTS = ['teclado', 'percusion', 'bajo', 'guiro'];

// Tiempo que tarda una ficha en bajar hasta la línea, por dificultad (segundos)
export const LOOK = [1.75, 1.4, 1.12];
// Separación mínima entre fichas, por dificultad (segundos). Define la altura de las fichas.
export const MIN_GAP = [0.3, 0.19, 0.125];
// Desde v1.1.0 las partidas ya no usan LOOK ni MIN_GAP: el tamaño y la velocidad salen de estos dos ajustes
// (medidos en un video de Piano Tiles: fichas de 1/4 de pantalla, pegadas, y casi 1 pantalla por segundo).
export const TILE_H = 0.25; // alto de una ficha (parte de la pantalla)
// Velocidad mínima y máxima por dificultad (pantallas por segundo). Dentro de ese rango la decide el tema.
export const SPEED = [[0.45, 0.85], [0.6, 1.1], [0.75, 1.4]];
export const HIT_Y = 0.8;   // dónde cae el pulso (parte de la pantalla, desde arriba)

// Cada vuelta al mismo tema va más rápida, música y fichas juntas (solo y versus).
// En solo sube de a poco (pedido de Diego): en la vuelta 1 la música va normal y solo las fichas bajan cada vez
// más rápido, hasta `step` más al final; desde la vuelta 2 se apuran juntas la música y las fichas, sin saltos.
// En versus sube de un salto en cada vuelta.
export const LAPS = {
  step: 0.1,         // cuánto sube cada vuelta (10 %)
  max: 2,            // velocidad máxima de la música
  gap: 3.2,          // segundos entre una vuelta y otra en solo (caben los 3 s de aplausos)
};
export const lapRate = (k) => Math.min(LAPS.max, 1 + LAPS.step * k);

// Versus de supervivencia
export const VERSUS = {
  maxErrors: 10,     // al llegar a esta cantidad de errores, pierdes
  rampEvery: 15,     // cada cuántos segundos sube la velocidad
  speedStep: 0.08,   // cuánto sube cada vez (8 %)
  maxSpeed: 2.2,     // velocidad máxima (2,2 veces la inicial)
  startSpeed: 0.7,   // velocidad inicial (pantallas por segundo)
};

// Reacciones en la batalla online
export const REACTIONS = ['¡VAMOO!', 'JAJAJA', 'UUUH', '¡AGUANTE!'];

export const COL = {
  bg: '#160822', lane: '#1d0b2c', pink: '#ff2e9a', yel: '#ffe500',
  grn: '#2dff6a', red: '#ff3b30', cyan: '#2de2ff',
};
