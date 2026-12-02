import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanEpgDescription } from './epgDescription';

// Live examples from the M11-A programme-page run (artifacts/m11a/programme-pages.json).
test('EPG filler descriptions become absent, genre prefixes are dropped, real text is kept', () => {
  assert.equal(cleanEpgDescription('sin descripción.'), undefined);
  assert.equal(cleanEpgDescription('Programación Alacantí TV.'), undefined);
  assert.equal(cleanEpgDescription('(Documental,Otros) Una familia de osos.'), 'Una familia de osos.');
  assert.equal(cleanEpgDescription('(Películas Eróticas) Texto.'), 'Texto.');
  assert.equal(cleanEpgDescription('(Cine,Ciencia Ficción,Drama,Acción) Texto.'), 'Texto.');
  assert.equal(cleanEpgDescription('(25) Capítulo veinticinco.'), '(25) Capítulo veinticinco.');
  assert.equal(cleanEpgDescription('(voz en off) Un narrador cuenta.'), '(voz en off) Un narrador cuenta.');
  assert.equal(cleanEpgDescription('Programación especial por el aniversario de la cadena, con invitados y actuaciones.'),
    'Programación especial por el aniversario de la cadena, con invitados y actuaciones.');
  assert.equal(cleanEpgDescription('(Documental,Otros)'), undefined);
  // PR #88 review: real content and editorial markers must survive.
  for (const kept of ['Programación de teletienda.', 'Programación de cine.', 'Programación especial: Gala de los Goya',
    '(Estreno) Capítulo 3.', '(VOS) Episodio.', '(Des)montando mitos del cine.']) {
    assert.equal(cleanEpgDescription(kept), kept);
  }
  assert.equal(cleanEpgDescription('(Series Dramáticas Españolas) Texto.'), 'Texto.');
  assert.equal(cleanEpgDescription(undefined), undefined);
});

test('a leading episode code is dropped only before real text', () => {
  // Live meta description of /programas/el-hormiguero, 2 Dec 2026.
  assert.equal(cleanEpgDescription('E2413 Pablo Motos capitanea un equipo.'), 'Pablo Motos capitanea un equipo.');
  assert.equal(cleanEpgDescription('T3 E12 Los concursantes llegan.'), 'Los concursantes llegan.');
  assert.equal(cleanEpgDescription('3x05: Marta descubre la verdad.'), 'Marta descubre la verdad.');
  assert.equal(cleanEpgDescription('(Programa,Humor) E2413 Pablo Motos.'), 'Pablo Motos.');
  for (const kept of ['E3 2026: la feria del videojuego.', '4x4 extremo por el desierto.', 'Eva y Ana viajan.']) {
    assert.equal(cleanEpgDescription(kept), kept);
  }
});
