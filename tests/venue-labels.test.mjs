import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../dist/courts.js', import.meta.url), 'utf8');
const courts = vm.runInNewContext(source + '\ntokyoCourts');

test('Tokyo venue suggestions keep Japanese values and a searchable English label in every ward', () => {
  assert.equal(courts.length, 368);
  assert.equal(new Set(courts.map(([ward]) => ward)).size, 23);
  for (const [ward, roman, venue, term] of courts) {
    assert.ok(ward && roman && venue && /[a-z]/i.test(term || ''), venue);
    assert.equal(term, term.trim());
  }
  assert.ok(courts.some(([, ward, venue, term]) => ward === 'koto' && venue.includes('有明') && term.includes('Ariake')));
});
