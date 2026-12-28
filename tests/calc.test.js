// Run: node --test tests/     (needs data/epr.sqlite and Python for the dump)
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const Calc = require('../src/calc.js');

const dump = `
import sqlite3, json, sys
db = sqlite3.connect(sys.argv[1]); db.row_factory = sqlite3.Row
t = ["meta","states","schedules","rates","materials","material_map","flat_tiers","exemptions","milestones"]
print(json.dumps({n: [dict(r) for r in db.execute("SELECT * FROM " + n)] for n in t}))`;
const data = Calc.shape(JSON.parse(execFileSync('python3', ['-c', dump, path.join(__dirname, '../data/epr.sqlite')], { maxBuffer: 1e7 })));

const input = (over = {}, part = {}, state = 'OR') => ({
  company: { revenue: '', allLines: false }, period: { from: 2027, to: 2027 }, changes: [],
  lines: [{ id: 'a', units: 10000, unitMult: 1, mode: 'units', states: [{ code: state, value: 10000 }],
    parts: [{ material: 'eps_white', weight: 1, wunit: 'lb', per: 1, ...part }] }],
  ...over,
});

test('pounds times the published rate', () => {
  assert.equal(Calc.estimate(data, input()).total.toFixed(2), '5900.00');
});

test('California adds plastic-component charges', () => {
  // 10,000 lb x (0.15 + 0.03 + 0.26) + 10,000 pieces x 0.001
  assert.equal(Calc.estimate(data, input({}, {}, 'CA')).total.toFixed(2), '4410.00');
});

test('percentage split and shared shipping cases', () => {
  const i = input({}, { material: 'corrugated', per: 10 });
  Object.assign(i.lines[0], { mode: 'percent', states: [{ code: 'CO', value: 25 }] });
  assert.equal(Calc.estimate(data, i).total.toFixed(2), '25.00'); // 250 lb x 0.10
});

test('unpriced states are flagged, never silently zero', () => {
  const r = Calc.estimate(data, input({}, {}, 'MN'));
  assert.deepEqual(r.gaps, ['MN']);
  assert.equal(r.years[0].states[0].status, 'unpriced');
});

test('forecast changes leave the baseline alone', () => {
  const i = input({ period: { from: 2027, to: 2028 }, changes: [{ state: 'OR', material: '*', type: 'pct', value: 10, from: 2028 }] });
  assert.equal(Calc.estimate(data, i).total.toFixed(2), '11800.00');
  assert.equal(Calc.estimate(data, i, { forecast: true }).total.toFixed(2), '12390.00');
  assert.equal(Calc.baseline(data, 'OR', 'eps_white').rate, 0.59);
});

test('exemption by revenue, and tonnage only when all products are entered', () => {
  assert.equal(Calc.estimate(data, input({ company: { revenue: '2to5' } })).total, 0);
  const small = input({}, { weight: 0.1 }); // 1,000 lb, under one ton
  assert.ok(Calc.estimate(data, small).total > 0);
  small.company.allLines = true;
  assert.equal(Calc.estimate(data, small).total, 0);
});

test('flat fee replaces the by-weight fee when cheaper', () => {
  const i = input({ company: { revenue: 'o10', allLines: true } }, { material: 'pe_foam', weight: 0.5 }); // 5,000 lb x 0.51
  assert.equal(Calc.estimate(data, i).total, 700);
});

test('every material resolves for every priced state', () => {
  for (const m of Object.keys(data.materials)) for (const s of ['OR', 'CO', 'CA']) assert.ok(data.map[m][s], `${m} ${s}`);
});
