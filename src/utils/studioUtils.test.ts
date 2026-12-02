import test from 'node:test';
import assert from 'node:assert/strict';
import { kelvinToRgb } from './studioUtils';
import {
  LAMP_CATALOG,
  getLampCatalogEntry,
  parseLampId,
  stepLampId,
} from '../lamps/types';

test('kelvinToRgb produces physically plausible warm-to-cool RGB shifts in [0, 1]', () => {
  const candle = kelvinToRgb(2000);
  const warm = kelvinToRgb(2700);
  const daylight = kelvinToRgb(5500);

  for (const c of [candle, warm, daylight]) {
    assert.ok(c.r >= 0 && c.r <= 1);
    assert.ok(c.g >= 0 && c.g <= 1);
    assert.ok(c.b >= 0 && c.b <= 1);
  }
  assert.ok(candle.r > candle.b);
  assert.ok(daylight.b > warm.b);
  assert.ok(warm.b > candle.b);
});

test('LAMP_CATALOG has 7 unique lamps with valid parsing and cyclic keyboard stepping', () => {
  assert.equal(LAMP_CATALOG.length, 7);
  const ids = new Set(LAMP_CATALOG.map((l) => l.id));
  assert.equal(ids.size, 7);

  assert.equal(parseLampId('#lattice-01'), 'lattice-01');
  assert.equal(parseLampId('SLUSE-01'), 'sluse-01');
  assert.equal(parseLampId('unknown-lamp'), null);

  const first = LAMP_CATALOG[0].id;
  const last = LAMP_CATALOG[LAMP_CATALOG.length - 1].id;
  assert.equal(stepLampId(last, 1), first);
  assert.equal(stepLampId(first, -1), last);
  assert.equal(getLampCatalogEntry('lattice-01').title, 'Lattice 01');
});
