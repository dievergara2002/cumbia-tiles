import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeDuels } from '../src/duels.js';

const row = (o) => ({ match_id: 'm', user_id: 'a', foe_id: 'b', song_id: 's', mode: 'duo', difficulty: 1, score: 100, foe_score: 90, won: true, created_at: '2026-12-24T10:00:00Z', player: { nickname: 'Diego' }, foe: { nickname: 'Pancho' }, ...o });
const other = (o) => row({ user_id: 'b', foe_id: 'a', player: { nickname: 'Pancho' }, foe: { nickname: 'Diego' }, ...o });

test('dúo: junta las dos filas y manda el puntaje final de cada uno', () => {
  // cada uno creyó que ganó porque vio puntos atrasados del otro
  const [d, ...rest] = mergeDuels([row({}), other({ score: 120, foe_score: 95, won: true })]);
  assert.equal(rest.length, 0);
  assert.deepEqual(d.players.map((p) => [p.nick, p.score]), [['Diego', 100], ['Pancho', 120]]);
  assert.equal(d.win, 1);
});
test('dúo: mismo puntaje es empate', () => assert.equal(mergeDuels([row({}), other({ score: 100 })])[0].win, null));
test('versus: gana el que aguantó aunque tenga menos puntos', () => {
  assert.equal(mergeDuels([row({ mode: 'versus', score: 50, won: true }), other({ mode: 'versus', score: 80, won: false })])[0].win, 0);
});
test('si el otro se desconectó queda una fila con sus últimos puntos', () => {
  const [d] = mergeDuels([row({ won: false })]);
  assert.deepEqual([d.win, d.players[1].nick, d.players[1].score], [1, 'Pancho', 90]);
});
test('lo más nuevo primero', () => {
  const r = mergeDuels([row({}), row({ match_id: 'n', created_at: '2026-12-25T10:00:00Z' })]);
  assert.equal(r[0].at, '2026-12-25T10:00:00Z');
});
test('dúo: si uno se quedó sin vidas gana el otro, aunque tenga menos puntos', () => {
  assert.equal(mergeDuels([row({ score: 300, won: false }), other({ score: 80, won: true })])[0].win, 1);
});
