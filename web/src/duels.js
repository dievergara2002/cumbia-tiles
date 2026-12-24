// Registros de partidas online. Cada jugador guarda su propia fila (tabla `duels`), así que una partida
// son dos filas con el mismo match_id. Si el otro se desconectó hay una sola, con sus últimos puntos conocidos.
export function mergeDuels(rows) {
  const by = new Map();
  for (const r of rows) by.set(r.match_id, [...(by.get(r.match_id) || []), r]);
  return [...by.values()].map(([a, b]) => {
    const one = (r) => ({ id: r.user_id, nick: r.player?.nickname || '¿?', score: r.score });
    const players = [one(a), b ? one(b) : { id: a.foe_id, nick: a.foe?.nickname || '¿?', score: a.foe_score }];
    let win; // posición del ganador en players; null = empate
    const agree = b && (a.won === null ? b.won === null : b.won === !a.won);
    // dúo: si no coinciden es porque uno vio puntos atrasados del otro; mandan los puntos finales de cada uno
    if (b && a.mode === 'duo' && !agree) win = a.score === b.score ? null : a.score > b.score ? 0 : 1;
    else if (b) win = a.won === b.won ? null : a.won ? 0 : 1; // versus: gana el que aguanta, no el que junta más puntos
    else win = a.won === null ? null : a.won ? 0 : 1;
    return { songId: a.song_id, mode: a.mode, diff: a.difficulty, at: a.created_at, players, win };
  }).sort((x, y) => (x.at < y.at ? 1 : -1));
}
