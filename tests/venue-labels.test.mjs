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

const areaSource = readFileSync(new URL('../dist/areas.js', import.meta.url), 'utf8');
test('All directory names resolve to the right ward and a searchable bilingual station', () => {
  const {directoryCourt,publicAreaFilter,publicLocationFilter}=vm.runInNewContext(source+'\n'+areaSource+'\n({directoryCourt,publicAreaFilter,publicLocationFilter})');
  for(const row of courts) {
    const [ward,roman,venue,en,jaStop,enStop]=row;
    assert.ok(jaStop && enStop && !jaStop.endsWith("駅") && /^[a-z -]+$/i.test(enStop),venue);
    assert.equal(directoryCourt(en)?.[2],venue,en);
    assert.equal(directoryCourt(venue)?.[3],en,venue);
    assert.ok(publicAreaFilter(roman)(venue),roman+" · "+venue);
    assert.ok(publicAreaFilter(ward)(en),ward+" · "+en);
    assert.ok(publicAreaFilter(enStop+" Station")(jaStop+"駅"),enStop+" · "+jaStop);
    assert.ok(publicAreaFilter(jaStop+"駅")(enStop+" Station"),jaStop+" · "+enStop);
    assert.ok(publicLocationFilter(jaStop+"駅")({venue:en,station:en}),en);
    assert.ok(publicLocationFilter(enStop+" Station")({venue}),venue);
    assert.ok(publicLocationFilter(roman+" Ward")({venue}),ward);
    assert.ok(publicLocationFilter(en)({venue}),en);
  }
  assert.equal(directoryCourt("Ariake"),undefined);
  assert.equal(directoryCourt("custom venue"),undefined);
  assert.equal(directoryCourt("ＡＲＩＡＫＥ  tennis PARK ")[0],"江東区");
});
