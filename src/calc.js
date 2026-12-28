// Pure fee arithmetic. No DOM, no storage: runs in the browser and in Node tests.
(function (root) {
  const LB = { g: 1 / 453.59237, oz: 1 / 16, lb: 1, kg: 2.20462262 };
  const TON_LB = { short: 2000, metric: 2204.62262 };
  const REVENUE_UPPER = { u1: 1e6, '1to2': 2e6, '2to5': 5e6, '5to10': 1e7, o10: Infinity };
  const BASE_YEAR = 2027;

  const num = (v) => (Number.isFinite(+v) && +v > 0 ? +v : 0);

  /** Units of one product line shipped into one state per year. */
  function stateUnits(line, row) {
    const mult = num(line.unitMult) || 1;
    return line.mode === 'percent' ? (num(line.units) * mult * num(row.value)) / 100 : num(row.value) * mult;
  }

  /** The baseline rate for a material in a state, before any forecast change. */
  function baseline(data, stateCode, materialId) {
    const state = data.states[stateCode];
    if (!state.has_law) return { status: 'no_law' };
    const schedule = data.schedules[stateCode];
    if (!schedule) return { status: 'unpriced' };
    const map = data.map[materialId][stateCode];
    if (!map.covered) return { status: 'not_covered', schedule };
    if (!map.rate) return { status: 'unpriced', schedule, why: 'The schedule has no matching category.' };
    return { status: schedule.status === 'final' ? 'priced' : 'preliminary', rate: map.rate.rate, row: map.rate, schedule, note: map.note };
  }

  /** Baseline plus the user's forecast changes that have started by `year`. */
  function rateFor(data, stateCode, materialId, year, changes) {
    const out = baseline(data, stateCode, materialId);
    if (out.status === 'not_covered') return out; // a forecast does not widen what a law covers
    const hits = (changes || [])
      .filter((c) => c.state === stateCode && (c.material === '*' || c.material === materialId) && +c.from <= year && c.value !== '' && Number.isFinite(+c.value))
      .sort((a, b) => a.from - b.from);
    for (const c of hits) {
      if (c.type === 'set') Object.assign(out, { rate: +c.value, status: 'assumed' });
      else if (out.rate !== undefined) Object.assign(out, { rate: out.rate * (1 + +c.value / 100), status: 'assumed' });
    }
    return out;
  }

  function partFee(data, stateCode, part, units, year, changes) {
    const material = data.materials[part.material];
    const per = num(part.per) || 1;
    const lbs = (num(part.weight) * LB[part.wunit] * units) / per;
    const r = rateFor(data, stateCode, part.material, year, changes);
    const res = { material, lbs, pieces: units / per, status: r.status, rate: r.rate, row: r.row, schedule: r.schedule, note: r.note || r.why || '', base: 0, surcharge: 0, fee: 0 };
    if (r.rate === undefined) return res;
    res.base = lbs * r.rate;
    if (r.row && r.row.reuse_lb != null) { // California plastic-component charges
      const share = material.composite && part.plastic !== '' && part.plastic != null ? Math.min(num(part.plastic), 100) / 100 : 1;
      res.plasticLbs = lbs * share;
      res.surcharge = res.plasticLbs * (r.row.reuse_lb + r.row.ppmf_lb) + res.pieces * r.row.ppmf_unit;
    }
    res.fee = res.base + res.surcharge;
    return res;
  }

  function cellStatus(parts) {
    const s = new Set(parts.map((p) => p.status));
    if (s.has('unpriced')) return s.size === 1 ? 'unpriced' : 'partial';
    for (const k of ['assumed', 'preliminary', 'priced', 'not_covered', 'no_law']) if (s.has(k)) return k;
    return 'empty';
  }

  /** One calendar (program) year. */
  function estimateYear(data, input, year, changes) {
    const cells = []; // product line x state
    input.lines.forEach((line) => {
      line.states.forEach((row) => {
        if (!row.code) return;
        const units = stateUnits(line, row);
        const parts = line.parts.filter((p) => p.material && num(p.weight)).map((p) => partFee(data, row.code, p, units, year, changes));
        if (!units || !parts.length) return;
        cells.push({ line: line.id, state: row.code, units, parts, status: cellStatus(parts), fee: parts.reduce((a, p) => a + p.fee, 0) });
      });
    });

    const states = {};
    for (const c of cells) {
      const st = (states[c.state] ||= { code: c.state, byWeight: 0, lbs: 0, statuses: [], adjustment: 0, fee: 0, notes: [] });
      st.byWeight += c.fee;
      st.lbs += c.parts.filter((p) => !['not_covered', 'no_law'].includes(p.status)).reduce((a, p) => a + p.lbs, 0);
      st.statuses.push(...c.parts.map((p) => ({ status: p.status })));
    }

    const revenue = REVENUE_UPPER[input.company.revenue];
    for (const st of Object.values(states)) {
      st.status = cellStatus(st.statuses);
      st.fee = st.byWeight;
      const rule = data.exemptions[st.code];
      if (!rule) continue;
      const tons = st.lbs / TON_LB[rule.ton_unit];
      st.tons = tons;
      st.tonUnit = rule.ton_unit;
      const byRevenue = revenue !== undefined && revenue <= rule.revenue_under;
      const lowTons = rule.tons_under != null && tons < rule.tons_under;
      const byTons = lowTons && input.company.allLines;
      if (rule.automatic && (byRevenue || byTons)) {
        st.status = 'exempt';
        st.fee = 0;
        st.notes.push(byRevenue ? 'Likely exempt: company revenue is under the state threshold.' : 'Likely exempt: total tonnage is under the state threshold.');
      } else {
        if (!rule.automatic && byRevenue) st.notes.push('May apply for a small-producer exemption. Fees are still counted.');
        if (lowTons && !input.company.allLines) st.notes.push('Could be exempt by tonnage. Tick "these are all our products" to apply it.');
        const tiers = data.tiers[st.code] || [];
        const tier = tiers.find((t) => tons >= t.lower && tons <= t.upper);
        const capped = tier && tier.revenue_cap && !(revenue <= tier.revenue_cap);
        if (tier && !capped) {
          if (!input.company.allLines) st.notes.push(`A flat fee of $${tier.dues.toLocaleString('en-US')} may be available. Tick "these are all our products" to compare.`);
          else if (tier.dues < st.byWeight) {
            st.fee = tier.dues;
            st.notes.push(`Flat fee used instead of the by-weight fee ($${tier.dues.toLocaleString('en-US')}).`);
          }
        }
      }
      st.adjustment = st.fee - st.byWeight;
    }

    const list = Object.values(states);
    return { year, cells, states: list, total: list.reduce((a, s) => a + s.fee, 0), projected: year > BASE_YEAR };
  }

  function estimate(data, input, { forecast = false } = {}) {
    const from = +input.period.from;
    const to = Math.max(from, +input.period.to);
    const changes = forecast ? input.changes : [];
    const years = [];
    for (let y = from; y <= to; y++) years.push(estimateYear(data, input, y, changes));
    const gaps = new Set();
    years.forEach((y) => y.states.forEach((s) => { if (['unpriced', 'partial'].includes(s.status)) gaps.add(s.code); }));
    return { years, total: years.reduce((a, y) => a + y.total, 0), gaps: [...gaps] };
  }

  /** Shape the database tables into the lookup object used above. */
  function shape(t) {
    const by = (rows, key) => Object.fromEntries(rows.map((r) => [r[key], r]));
    const rates = by(t.rates, 'id');
    const data = {
      meta: Object.fromEntries(t.meta.map((m) => [m.key, m.value])),
      states: by(t.states, 'code'), schedules: by(t.schedules, 'state'), materials: by(t.materials, 'id'),
      exemptions: by(t.exemptions, 'state'), milestones: t.milestones, rates: t.rates, map: {}, tiers: {},
    };
    for (const m of t.material_map) (data.map[m.material_id] ||= {})[m.state] = { covered: m.covered, note: m.note, rate: m.rate_id ? rates[m.rate_id] : null };
    for (const tier of t.flat_tiers) (data.tiers[tier.schedule_id.slice(0, 2)] ||= []).push(tier);
    return data;
  }

  const api = { estimate, rateFor, baseline, shape, stateUnits, LB, BASE_YEAR };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Calc = api;
})(globalThis);
