(async () => {
  const KEY = 'epr-estimator-v1'; // only the user's own entries are stored, never fee data
  const $ = (s) => document.querySelector(s);
  const money = (n) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: Math.abs(n) < 100 ? 2 : 0 });
  const rateText = (n) => (n < 0 ? '-$' : '$') + Math.abs(n).toFixed(Math.abs(n * 100 - Math.round(n * 100)) > 1e-6 ? 4 : 2);
  const nice = (d) => (d ? new Date(d + 'T00:00:00').toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' }) : 'no date set');
  const YEARS = [2027, 2028, 2029, 2030, 2031, 2032];
  const uid = () => Math.random().toString(36).slice(2, 9);

  // ---- DOM helper (text is always set as text, never as HTML) ----
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.dataset.value = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    el.append(...kids.flat(Infinity).filter((c) => c != null && c !== false));
    if ('value' in el.dataset) el.value = el.dataset.value; // after <option>s exist
    return el;
  }
  const link = (text, url) => h('a', { href: url, target: '_blank', rel: 'noopener' }, text);

  // ---- one shared tooltip ----
  const tip = $('#tip');
  let tipOwner = null, hideTimer = 0;
  function showTip(btn, content) {
    clearTimeout(hideTimer);
    if (tipOwner && tipOwner !== btn) hideTip();
    tipOwner = btn;
    tip.replaceChildren(...content());
    tip.showPopover?.();
    btn.setAttribute('aria-describedby', 'tip');
    btn.setAttribute('aria-expanded', 'true');
    const r = btn.getBoundingClientRect(), t = tip.getBoundingClientRect();
    tip.style.left = Math.max(8, Math.min(r.left - 12, innerWidth - t.width - 8)) + 'px';
    tip.style.top = (r.bottom + t.height + 8 > innerHeight ? Math.max(8, r.top - t.height - 6) : r.bottom + 6) + 'px';
  }
  function hideTip() {
    tip.hidePopover?.();
    tipOwner?.removeAttribute('aria-describedby');
    tipOwner?.setAttribute('aria-expanded', 'false');
    tipOwner = null;
  }
  const hideSoon = () => { hideTimer = setTimeout(hideTip, 150); };
  function help(label, text, url, linkText) {
    const content = () => [h('div', null, typeof text === 'function' ? text() : text), url ? h('div', null, link(linkText || 'Source', url)) : null].filter(Boolean);
    const b = h('button', { type: 'button', class: 'tipbtn', 'aria-label': 'Help: ' + label, 'aria-expanded': 'false' }, '?');
    for (const e of ['pointerenter', 'focus', 'click']) b.addEventListener(e, (ev) => { ev.preventDefault(); showTip(b, content); });
    b.addEventListener('pointerleave', hideSoon);
    b.addEventListener('blur', (e) => { if (!tip.contains(e.relatedTarget)) hideSoon(); });
    return b;
  }
  tip.addEventListener('pointerenter', () => clearTimeout(hideTimer));
  tip.addEventListener('pointerleave', hideSoon);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideTip(); });
  document.addEventListener('pointerdown', (e) => { if (tipOwner && e.target !== tipOwner && !tip.contains(e.target)) hideTip(); });
  addEventListener('scroll', () => tipOwner && hideTip(), { passive: true });

  // ---- database ----
  let data;
  try {
    const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const SQL = await initSqlJs({ wasmBinary: bytes(EPR_WASM) });
    const db = new SQL.Database(bytes(EPR_DB));
    const all = (table) => {
      const st = db.prepare(`SELECT * FROM ${table}`), rows = [];
      while (st.step()) rows.push(st.getAsObject());
      st.free();
      return rows;
    };
    data = Calc.shape(Object.fromEntries(['meta', 'states', 'schedules', 'rates', 'materials', 'material_map', 'flat_tiers', 'exemptions', 'milestones'].map((t) => [t, all(t)])));
    db.close();
  } catch (err) {
    $('#loading').textContent = 'The fee schedules could not be loaded in this browser: ' + err.message;
    return;
  }

  // ---- user entries ----
  const newPart = (material = '', weight = '', wunit = 'g', per = 1) => ({ material, weight, wunit, per, plastic: 100 });
  const newLine = () => ({ id: uid(), name: '', units: '', unitMult: 1, mode: 'percent', states: [{ code: 'CA', value: '' }], parts: [newPart()] });
  const blank = () => ({ company: { name: '', revenue: '', allLines: false, role: '' }, period: { from: 2027, to: 2027 }, view: 'current', lines: [newLine()], changes: [] });

  /** Accept saved or imported entries only in the expected shape. */
  function clean(raw) {
    if (!raw || !Array.isArray(raw.lines) || !Array.isArray(raw.changes)) throw new Error('Not an estimator file.');
    const b = blank();
    return {
      company: { ...b.company, ...raw.company }, period: { ...b.period, ...raw.period }, view: raw.view === 'forecast' ? 'forecast' : 'current',
      lines: raw.lines.map((l) => ({
        ...newLine(), ...l, id: String(l.id || uid()),
        states: (l.states || []).filter((s) => !s.code || data.states[s.code]),
        parts: (l.parts || []).filter((p) => !p.material || data.materials[p.material]).map((p) => ({ ...newPart(), ...p, wunit: Calc.LB[p.wunit] ? p.wunit : 'g' })),
      })),
      changes: raw.changes.filter((c) => data.states[c.state]).map((c) => ({ ...c, id: String(c.id || uid()) })),
    };
  }
  let input;
  try { input = clean(JSON.parse(localStorage.getItem(KEY))); } catch { input = blank(); }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(input)); } catch { /* storage blocked: still works */ } };

  // ---- form controls ----
  const opt = (value, text) => h('option', { value }, text);
  function field(label, control, tipEl) {
    control.id ||= 'f' + uid();
    return h('div', { class: 'field' }, h('span', null, h('label', { for: control.id }, label), tipEl), control);
  }
  const bind = (el, obj, key, after) => {
    const ev = el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input';
    el.addEventListener(ev, () => { obj[key] = el.type === 'checkbox' ? el.checked : el.value; save(); (after || results)(); });
    return el;
  };
  const select = (obj, key, options, after, attrs) => bind(h('select', { ...attrs, value: String(obj[key]) }, options), obj, key, after);
  const textIn = (obj, key, attrs) => bind(h('input', { type: 'text', ...attrs, value: obj[key] }), obj, key);
  const numIn = (obj, key, attrs) => bind(h('input', { type: 'number', min: '0', step: 'any', inputmode: 'decimal', ...attrs, value: obj[key] }), obj, key);

  const lawCodes = Object.values(data.states).filter((s) => s.has_law).map((s) => s.code);
  const stateOptions = () => {
    const sorted = Object.values(data.states).sort((a, b) => a.name.localeCompare(b.name));
    return [opt('', 'Choose a state'),
      h('optgroup', { label: 'Has a packaging EPR law' }, sorted.filter((s) => s.has_law).map((s) => opt(s.code, s.name))),
      h('optgroup', { label: 'No packaging EPR law' }, sorted.filter((s) => !s.has_law).map((s) => opt(s.code, s.name)))];
  };
  const groups = [...new Set(Object.values(data.materials).sort((a, b) => a.sort - b.sort).map((m) => m.grp))];
  const materialsIn = (g) => Object.values(data.materials).filter((m) => m.grp === g).sort((a, b) => a.sort - b.sort);

  // ---- product lines ----
  function matchText(id) {
    const rows = ['OR', 'CO', 'CA'].map((s) => {
      const m = data.map[id][s];
      const what = !m.covered ? 'not covered by the law' : !m.rate ? 'no matching category (not priced)' : `${m.rate.category}: ${rateText(m.rate.rate)}/lb`;
      return h('li', null, `${data.states[s].name}: ${what}`);
    });
    return [data.materials[id].hint, h('p', null, 'Matched to:'), h('ul', null, rows)].map((x) => x);
  }

  function partRow(line, part) {
    part.grp = part.material ? data.materials[part.material].grp : part.grp || '';
    const category = select(part, 'grp', [opt('', 'Choose'), groups.map((g) => opt(g, g))], () => { part.material = ''; save(); drawLines(); results(); });
    const specific = select(part, 'material', [opt('', part.grp ? 'Choose' : 'Pick a category first'), part.grp ? materialsIn(part.grp).map((m) => opt(m.id, m.name)) : []], () => { drawLines(); results(); });
    const m = data.materials[part.material];
    return h('div', { class: 'part' },
      field('Category', category),
      field('Material', specific, m ? help(m.name, () => h('div', null, matchText(m.id)), data.schedules.OR.url, 'Oregon schedule') : help('material', 'Each choice is matched to the official category in every state’s fee schedule.')),
      field('Weight of part', numIn(part, 'weight'), help('weight', 'The empty weight of this one packaging part.')),
      field('Unit', select(part, 'wunit', ['g', 'oz', 'lb', 'kg'].map((u) => opt(u, u)))),
      field('Products per part', numIn(part, 'per', { min: '1' }), help('products per part', 'Use 1 for packaging on each product. For a shipping case holding 24 bags, enter 24.')),
      m?.composite ? field('Plastic share %', numIn(part, 'plastic', { max: '100' }), help('plastic share', 'California charges extra per pound of plastic in a part. 100% gives the highest estimate.', data.schedules.CA.url)) : null,
      h('button', { type: 'button', 'aria-label': 'Remove part', onclick: () => { line.parts.splice(line.parts.indexOf(part), 1); save(); drawLines(); results(); } }, 'Remove'));
  }

  function lineCard(line, i) {
    const redraw = () => { save(); drawLines(); results(); };
    const pct = line.mode === 'percent';
    const note = h('small', { class: 'alloc', 'data-line': line.id });
    return h('fieldset', { class: 'card' },
      h('legend', null, h('h2', null, `Product line ${i + 1}`)),
      h('div', { class: 'row' },
        field('Name', textIn(line, 'name', { placeholder: 'e.g. Upright vacuum' })),
        field('Products sold per year', numIn(line, 'units'), help('volume', 'Total sold across the whole US in a year. Needed when you split by percentage.')),
        field('Volume in', select(line, 'unitMult', [opt('1', 'units'), opt('1000', 'thousand units'), opt('1000000', 'million units')])),
        input.lines.length > 1 ? h('button', { type: 'button', onclick: () => { input.lines.splice(i, 1); redraw(); } }, 'Remove line') : null),
      h('h3', null, 'Packaging parts'),
      line.parts.map((p) => partRow(line, p)),
      h('p', null, h('button', { type: 'button', onclick: () => { line.parts.push(newPart()); redraw(); } }, '+ Add packaging part')),
      h('h3', null, 'Where it ships'),
      h('div', { class: 'row' }, field('Split by', select(line, 'mode', [opt('percent', 'percentage of sales'), opt('units', 'number of units')], redraw), help('split', 'Only states you list are estimated. The rest of your sales need no entry.'))),
      line.states.map((row) => h('div', { class: 'part' },
        field('State', select(row, 'code', stateOptions(), redraw), row.code ? stateHelp(row.code) : null),
        field(pct ? 'Share of sales %' : 'Units shipped there', numIn(row, 'value', pct ? { max: '100' } : {})),
        h('button', { type: 'button', 'aria-label': 'Remove state', onclick: () => { line.states.splice(line.states.indexOf(row), 1); redraw(); } }, 'Remove'))),
      h('p', { class: 'row' },
        h('button', { type: 'button', onclick: () => { line.states.push({ code: '', value: '' }); redraw(); } }, '+ Add state'),
        h('button', { type: 'button', onclick: () => { for (const c of lawCodes) if (!line.states.some((s) => s.code === c)) line.states.push({ code: c, value: '' }); line.states = line.states.filter((s) => s.code); redraw(); } }, '+ Add all EPR-law states'),
        note));
  }

  function stateHelp(code) {
    const s = data.states[code];
    return help(s.name, () => h('div', null, s.has_law ? `${s.law}. ${s.pricing_note}` : `${s.stage}. No packaging EPR fees today.`), s.has_law ? s.law_url : s.stage_url, s.has_law ? 'Read the law' : 'Source');
  }

  // ---- examples (weights and volumes are made up) ----
  const example = (name, units, unitMult, parts) => ({ ...newLine(), name, units, unitMult, parts: parts.map((p) => newPart(...p)), states: [['CA', 12], ['CO', 1.8], ['OR', 1.3], ['WA', 2.4]].map(([code, value]) => ({ code, value })) });
  const EXAMPLES = {
    'Vacuum cleaner': () => example('Vacuum cleaner (example)', 200, '1000', [['eps_white', 350], ['ldpe_film', 40], ['corrugated', 1200], ['esd', 15]]),
    'Potato chips': () => example('Potato chips (example)', 20, '1000000', [['pouch', 7], ['corrugated_bulk', 450, 'g', 24]]),
  };

  // ---- estimate tab ----
  let linesBox, resultsBox;
  function buildEstimate() {
    const c = input.company;
    linesBox = h('div');
    resultsBox = h('div', { class: 'card', 'aria-live': 'polite' });
    const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: async (e) => {
      try { input = clean(JSON.parse(await e.target.files[0].text())); save(); buildAll(); } catch (err) { alert('Could not load that file. ' + err.message); }
    } });
    $('#estimate').replaceChildren(
      h('details', { class: 'card noprint', open: !c.revenue },
        h('summary', null, 'About the company (optional, sharpens the estimate)'),
        h('div', { class: 'row' },
          field('Company or client', textIn(c, 'name')),
          field('Annual gross revenue', select(c, 'revenue', [opt('', 'Not sure'), opt('u1', 'Under $1M'), opt('1to2', '$1M to under $2M'), opt('2to5', '$2M to under $5M'), opt('5to10', '$5M to under $10M'), opt('o10', '$10M or more')]), help('revenue', 'Small companies are exempt in several states. Thresholds are on the Law tab.')),
          field('Relationship to the product', select(c, 'role', [opt('', 'Not sure'), opt('brand', 'We own the brand'), opt('licensee', 'We license the brand'), opt('importer', 'We import it'), opt('seller', 'We only distribute or sell it')]), help('producer', 'Each state decides who pays. Usually the brand owner, then the licensee, importer and distributor.')),
          h('div', { class: 'check' }, bind(h('input', { type: 'checkbox', id: 'allLines', checked: c.allLines }), c, 'allLines'), h('label', { for: 'allLines' }, 'These are all our products'), help('all products', 'Tonnage exemptions and flat fees depend on everything the company sells into a state. Tick only if every product is entered below.')))),
      h('div', { class: 'card row noprint' },
        field('From year', select(input.period, 'from', YEARS.map((y) => opt(y, y))), help('period', 'Published rates are for 2027. Later years repeat them unless your forecast changes them.')),
        field('To year', select(input.period, 'to', YEARS.map((y) => opt(y, y)))),
        field('Rates', select(input, 'view', [opt('current', 'Current law (baseline)'), opt('forecast', 'My forecast')]), help('rates view', 'The baseline is the published schedules and cannot be edited. Your forecast adds the changes on the Forecast tab.'))),
      linesBox,
      h('div', { class: 'row noprint', style: 'margin-bottom:1rem' },
        h('button', { type: 'button', class: 'primary', onclick: () => { input.lines.push(newLine()); save(); drawLines(); results(); } }, '+ Add product line'),
        Object.entries(EXAMPLES).map(([label, make]) => h('button', { type: 'button', onclick: () => {
          const only = input.lines.length === 1 && !input.lines[0].units && !input.lines[0].parts.some((p) => p.material);
          if (only) input.lines = [make()]; else input.lines.push(make());
          save(); drawLines(); results();
        } }, `Try example: ${label}`))),
      resultsBox,
      h('div', { class: 'row noprint' },
        h('button', { type: 'button', onclick: exportCsv }, 'Export spreadsheet (CSV)'),
        h('button', { type: 'button', onclick: () => print() }, 'Print or save as PDF'),
        h('button', { type: 'button', onclick: () => download(JSON.stringify(input, null, 2), 'application/json', fileName('json')) }, 'Save entries to file'),
        h('button', { type: 'button', onclick: () => file.click() }, 'Load file'), file,
        h('button', { type: 'button', onclick: () => { if (confirm('Clear all entries and forecasts from this browser?')) { input = blank(); localStorage.removeItem(KEY); buildAll(); } } }, 'Clear all')));
    drawLines();
    results();
  }
  function drawLines() {
    hideTip();
    const open = document.activeElement?.id;
    linesBox.replaceChildren(...input.lines.map(lineCard));
    if (open) document.getElementById(open)?.focus();
  }

  const BADGE = {
    priced: ['ok', 'Final 2027 rates'], preliminary: ['warn', 'Preliminary rates'], assumed: ['warn', 'Your assumption'],
    unpriced: ['warn', 'Not Yet Priced'], partial: ['warn', 'Partly priced'], exempt: ['', 'Likely exempt'],
    not_covered: ['', 'Not covered'], no_law: ['', 'No EPR law'], empty: ['', ''],
  };
  const badge = (s) => h('span', { class: 'badge ' + BADGE[s][0] }, BADGE[s][1]);
  const feeText = (status, fee) => (status === 'unpriced' ? 'Not Yet Priced' : money(fee) + (status === 'partial' ? ' +' : ''));
  const lineName = (id) => input.lines.find((l) => l.id === id)?.name || `Product line ${input.lines.findIndex((l) => l.id === id) + 1}`;

  /** Totals across the period, grouped by a key, with the worst status kept. */
  function group(items, key) {
    const out = new Map();
    for (const it of items) {
      const g = out.get(it[key]) || { key: it[key], fee: 0, statuses: new Set(), notes: new Set() };
      g.fee += it.fee; g.statuses.add(it.status); (it.notes || []).forEach((n) => g.notes.add(n));
      out.set(it[key], g);
    }
    for (const g of out.values()) {
      const s = g.statuses;
      g.status = s.has('partial') || (s.has('unpriced') && s.size > 1) ? 'partial' : ['unpriced', 'assumed', 'preliminary', 'priced', 'exempt', 'not_covered', 'no_law'].find((k) => s.has(k));
    }
    return [...out.values()];
  }

  const current = () => Calc.estimate(data, input, { forecast: input.view === 'forecast' });

  function sources(code) {
    const s = data.states[code], sch = data.schedules[code];
    if (!s.has_law) return [link('Source', s.stage_url)];
    return [link('Law', s.law_url), ' · ', sch ? link('Fee schedule', sch.url) : link('Regulator', s.regulator_url),
      h('br'), h('small', null, sch ? (sch.in_force_from ? `Applies from ${nice(sch.in_force_from)}, published ${nice(sch.published)}` : `Not in force. Published ${nice(sch.published)}`) : 'No schedule in force')];
  }

  function results() {
    // percentage reminder under each line
    for (const el of document.querySelectorAll('.alloc')) {
      const line = input.lines.find((l) => l.id === el.dataset.line);
      const sum = line.states.reduce((a, s) => a + (+s.value || 0), 0);
      el.textContent = line.mode !== 'percent' || !sum ? '' : sum > 100 ? `Shares add to ${+sum.toFixed(2)}%. They cannot be more than 100%.` : `${+sum.toFixed(2)}% of sales entered.`;
    }
    const est = current();
    const cells = est.years.flatMap((y) => y.cells);
    if (!cells.length) {
      resultsBox.replaceChildren(h('h2', null, 'Estimate'), h('p', { class: 'muted' }, 'Enter a material, a weight, a volume and a state to see fees. Or try an example.'));
      return;
    }
    const byState = group(est.years.flatMap((y) => y.states.map((s) => ({ ...s }))), 'code');
    const byLine = group(cells, 'line');
    const adjustment = est.years.reduce((a, y) => a + y.states.reduce((b, s) => b + s.adjustment, 0), 0);
    const { from, to } = input.period;
    const period = +to > +from ? `${from} to ${to}` : String(from);
    const over = input.lines.some((l) => l.mode === 'percent' && l.states.reduce((a, s) => a + (+s.value || 0), 0) > 100);
    const notes = [];
    if (over) notes.push('A product line’s state shares add to more than 100%, so this total is too high.');
    if (est.gaps.length) notes.push(`Not included, because no rate exists yet: ${est.gaps.map((c) => data.states[c].name).join(', ')}. Your real cost will be higher.`);
    if (byState.some((s) => s.statuses.has('preliminary'))) notes.push('California’s rates are preliminary and may change.');
    if (est.years.some((y) => y.projected)) notes.push('Years after 2027 are projections. Their rates have not been published.');
    if (input.company.role === 'seller') notes.push('As a distributor or seller you may not be the producer. Check each state’s definition.');

    const blocks = [
      h('h2', null, `Estimated EPR fees, ${period}`, input.company.name ? ` for ${input.company.name}` : ''),
      h('div', { class: 'total' }, money(est.total), est.gaps.length ? ' +' : ''),
      h('p', { class: 'muted' }, input.view === 'forecast' ? `My forecast. Current law gives ${money(Calc.estimate(data, input).total)}.` : 'Current law baseline.'),
      notes.map((n) => h('p', { class: 'note' }, n)),
      h('div', { class: 'scroll' }, h('table', null, h('caption', null, 'By state'),
        h('thead', null, h('tr', null, h('th', null, 'State'), h('th', { class: 'n' }, 'Fees'), h('th', null, 'Basis'), h('th', null, 'Sources'))),
        h('tbody', null, byState.map((s) => h('tr', null,
          h('td', null, data.states[s.key].name), h('td', { class: 'n' }, feeText(s.status, s.fee)),
          h('td', null, badge(s.status), [...s.notes].map((n) => h('div', null, h('small', null, n)))),
          h('td', null, sources(s.key))))))),
      h('div', { class: 'scroll' }, h('table', null, h('caption', null, 'By product line'),
        h('thead', null, h('tr', null, h('th', null, 'Product line'), h('th', { class: 'n' }, 'Fees'), h('th', null, ''))),
        h('tbody', null,
          byLine.map((l) => h('tr', null, h('td', null, lineName(l.key)), h('td', { class: 'n' }, feeText(l.status, l.fee)), h('td', null, l.status === 'partial' || l.status === 'unpriced' ? badge(l.status) : null))),
          Math.abs(adjustment) > 0.005 ? h('tr', null, h('td', null, 'Exemptions and flat fees (company-wide)'), h('td', { class: 'n' }, money(adjustment)), h('td')) : null))),
      est.years.length > 1 ? h('div', { class: 'scroll' }, h('table', null, h('caption', null, 'By year'),
        h('tbody', null, est.years.map((y) => h('tr', null, h('td', null, y.year + (y.projected ? ' (projection)' : '')), h('td', { class: 'n' }, money(y.total))))))) : null,
      mathBlock(est.years[0])];
    resultsBox.replaceChildren(...blocks.flat(Infinity).filter(Boolean));
  }

  function mathBlock(year) {
    const open = resultsBox.querySelector('details')?.open;
    return h('details', { open }, h('summary', null, `Show the math (${year.year})`),
      h('div', { class: 'scroll' }, h('table', null,
        h('thead', null, h('tr', null, ['Product line', 'State', 'Material and official category'].map((t) => h('th', null, t)), ['Pounds', 'Rate per lb', 'CA plastic charges', 'Fee'].map((t) => h('th', { class: 'n' }, t)))),
        h('tbody', null, year.cells.flatMap((c) => c.parts.map((p) => h('tr', null,
          h('td', null, lineName(c.line)), h('td', null, c.state),
          h('td', null, p.material.name, h('br'), h('small', null, p.row ? (p.row.code ? p.row.code + ' ' : '') + p.row.category : BADGE[p.status][1]), p.note ? [' ', help('category match', p.note)] : null),
          h('td', { class: 'n' }, Math.round(p.lbs).toLocaleString('en-US')),
          h('td', { class: 'n' }, p.rate === undefined ? '' : rateText(p.rate), p.status === 'assumed' ? ' *' : ''),
          h('td', { class: 'n' }, p.surcharge ? money(p.surcharge) : ''),
          h('td', { class: 'n' }, p.status === 'unpriced' ? 'Not Yet Priced' : money(p.fee)))))))),
      h('p', null, h('small', null, 'Fee = pounds × rate, plus California plastic charges. Schedule rates already include automatic recyclability adjustments; optional recycled-content and design bonuses are not modeled. * means your forecast rate.')));
  }

  // ---- export ----
  const fileName = (ext) => `epr-estimate-${(input.company.name || 'client').replace(/[^\w-]+/g, '-')}.${ext}`;
  function download(text, type, name) {
    const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function exportCsv() {
    const est = current();
    // Text that a spreadsheet would read as a formula is prefixed with an apostrophe.
    const cell = (v) => { let s = String(v ?? ''); if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replaceAll('"', '""') + '"'; };
    const rows = [['Year', 'Rates', 'Product line', 'State', 'Material', 'Official category', 'Pounds', 'Rate per lb', 'CA plastic charges', 'Fee USD', 'Status', 'Law', 'Fee schedule', 'Applies from', 'Data checked']];
    for (const y of est.years) {
      for (const c of y.cells) for (const p of c.parts) {
        const s = data.states[c.state];
        rows.push([y.year, input.view === 'forecast' ? 'Forecast' : 'Current law', lineName(c.line), s.name, p.material.name, p.row?.category || '', +p.lbs.toFixed(2), p.rate ?? '', +p.surcharge.toFixed(2), p.status === 'unpriced' ? 'Not Yet Priced' : +p.fee.toFixed(2), BADGE[p.status][1], s.law_url || s.stage_url, p.schedule?.url || '', p.schedule?.in_force_from || '', data.meta.as_of]);
      }
      for (const s of y.states) if (Math.abs(s.adjustment) > 0.005) rows.push([y.year, '', 'Exemption or flat fee (company-wide)', data.states[s.code].name, '', '', '', '', '', +s.adjustment.toFixed(2), s.notes.join(' ')]);
    }
    rows.push(['Total', '', '', '', '', '', '', '', '', +est.total.toFixed(2), est.gaps.length ? 'Excludes Not Yet Priced: ' + est.gaps.join(' ') : '']);
    download('\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n'), 'text/csv', fileName('csv'));
  }

  // ---- law & schedules tab ----
  function buildLaw() {
    const box = h('div');
    const pick = { code: 'CA' };
    const draw = () => {
      const s = data.states[pick.code], sch = data.schedules[pick.code], ex = data.exemptions[pick.code];
      if (!s.has_law) {
        box.replaceChildren(h('div', { class: 'card' }, h('h2', null, s.name), h('p', null, s.stage + '.'), h('p', null, link('Source', s.stage_url), ` · checked ${nice(s.checked_on)}`)));
        return;
      }
      const miles = data.milestones.filter((m) => m.state === s.code);
      const rows = sch ? data.rates.filter((r) => r.schedule_id === sch.id) : [];
      const changed = (r) => {
        const mats = Object.values(data.materials).filter((m) => data.map[m.id][s.code]?.rate?.id === r.id);
        const out = [];
        for (const m of mats) {
          const f = Calc.rateFor(data, s.code, m.id, +input.period.to, input.changes);
          if (f.status === 'assumed') out.push(`${m.name}: ${rateText(f.rate)}`);
        }
        return out.join('; ');
      };
      const forecasting = input.changes.some((c) => c.state === s.code);
      box.replaceChildren(
        h('div', { class: 'card' }, h('h2', null, `${s.name}: ${s.law}`),
          h('p', null, link('Read the law', s.law_url), ' · ', link(s.regulator, s.regulator_url), ` · signed ${nice(s.signed)} · checked ${nice(s.checked_on)}`),
          h('p', null, h('strong', null, 'Producer organization: '), s.pro),
          h('p', null, h('strong', null, 'Who pays: '), s.producer_rule),
          h('p', null, h('strong', null, 'Exemptions: '), s.exemption_rule, ' ', ex ? link('Source', ex.url) : null),
          h('p', null, h('strong', null, 'Penalties: '), s.penalties),
          h('h3', null, 'Dates written into law or published'),
          h('table', null, h('tbody', null, miles.map((m) => h('tr', null, h('td', null, nice(m.date)), h('td', null, m.title), h('td', null, link('Source', m.url))))))),
        h('div', { class: 'card' }, h('h2', null, 'Fee schedule'),
          h('p', { class: 'note' }, s.pricing_note),
          sch ? [
            h('p', null, link(sch.title, sch.url), ` · published ${nice(sch.published)} · ${sch.in_force_from ? 'applies from ' + nice(sch.in_force_from) : 'preliminary, not in force'} · checked ${nice(sch.checked_on)}`),
            s.code === 'CA' ? h('p', null, 'Plastic components also pay the reuse, weight and per-piece charges shown.') : null,
            data.tiers[s.code] ? h('p', null, `Flat fees (${data.tiers[s.code][0].unit === 'metric' ? 'metric' : 'short'} tons a year): ` + data.tiers[s.code].map((t) => `${t.lower} to ${t.upper} t: $${t.dues.toLocaleString('en-US')}`).join(', ') + '.') : null,
            h('div', { class: 'scroll' }, h('table', null,
              h('thead', null, h('tr', null, h('th', null, 'Official category'), h('th', { class: 'n' }, '$ per lb'), s.code === 'CA' ? ['Reuse $/lb', 'PPMF $/lb', 'PPMF $/piece'].map((t) => h('th', { class: 'n' }, t)) : null, forecasting ? h('th', null, `Your forecast, ${input.period.to}`) : null)),
              h('tbody', null, rows.map((r) => h('tr', null,
                h('td', null, (r.code ? r.code + ' · ' : '') + r.category), h('td', { class: 'n' }, rateText(r.rate)),
                s.code === 'CA' ? [r.reuse_lb, r.ppmf_lb, r.ppmf_unit].map((v) => h('td', { class: 'n' }, v == null ? '' : '$' + v)) : null,
                forecasting ? h('td', null, changed(r)) : null))))),
          ] : null));
    };
    $('#law').replaceChildren(h('div', { class: 'card row' }, field('State', select(pick, 'code', stateOptions().slice(1), draw))), box);
    draw();
  }

  // ---- forecast tab ----
  function buildForecast() {
    const redraw = () => { save(); buildForecast(); results(); };
    const draft = { state: 'WA', material: '*', type: 'set', value: '', from: 2028, note: '' };
    const mats = [opt('*', 'All materials'), groups.map((g) => h('optgroup', { label: g }, materialsIn(g).map((m) => opt(m.id, m.name))))];
    const valueIn = numIn(draft, 'value', { min: null, required: true });
    const form = h('form', { class: 'card row', onsubmit: (e) => {
      e.preventDefault();
      input.changes.push({ ...draft, id: uid() });
      input.view = 'forecast';
      $('#estimate select[data-value="current"]')?.setAttribute('data-value', 'forecast');
      save(); buildEstimate(); buildForecast();
    } },
      field('State', select(draft, 'state', stateOptions().slice(1), () => {})),
      field('Material', select(draft, 'material', mats, () => {})),
      field('Change', select(draft, 'type', [opt('set', 'Set rate to $ per lb'), opt('pct', 'Raise or lower by %')], () => {}), help('change', 'Set a rate for a state that has none, or move an existing rate up or down. A percentage does nothing where there is no rate.')),
      field('Amount', valueIn),
      field('Starting year', select(draft, 'from', YEARS.map((y) => opt(y, y)), () => {})),
      field('Why', textIn(draft, 'note', { placeholder: 'e.g. expected 2028 schedule' })),
      h('button', { type: 'submit', class: 'primary' }, 'Add change'));
    const upcoming = data.milestones.filter((m) => m.date && m.date >= data.meta.as_of).sort((a, b) => a.date.localeCompare(b.date));
    $('#forecast').replaceChildren(
      h('p', null, 'The current-law baseline never changes here. Add assumptions on top of it, then compare. Everything you add is marked “Your assumption”.'),
      form,
      h('div', { class: 'card' }, h('h2', null, 'Your changes against the baseline'),
        input.changes.length ? h('div', { class: 'scroll' }, h('table', null,
          h('thead', null, h('tr', null, ['From', 'State', 'Material', 'Baseline', 'Your change', 'Why', ''].map((t) => h('th', null, t)))),
          h('tbody', null, input.changes.map((c) => {
            const b = c.material === '*' ? null : Calc.baseline(data, c.state, c.material);
            return h('tr', null,
              h('td', null, c.from), h('td', null, data.states[c.state].name), h('td', null, c.material === '*' ? 'All materials' : data.materials[c.material]?.name),
              h('td', null, b ? (b.rate !== undefined ? rateText(b.rate) + '/lb' : BADGE[b.status][1]) : data.schedules[c.state] ? 'Published schedule' : 'Not Yet Priced'),
              h('td', null, c.type === 'set' ? `${rateText(+c.value)}/lb` : `${+c.value > 0 ? '+' : ''}${c.value}%`),
              h('td', null, c.note),
              h('td', null, h('button', { type: 'button', onclick: () => { input.changes.splice(input.changes.indexOf(c), 1); redraw(); } }, 'Remove')));
          })))) : h('p', { class: 'muted' }, 'None yet.')),
      h('div', { class: 'card' }, h('h2', null, 'What is already scheduled to happen'),
        h('p', { class: 'muted' }, 'Enacted and published dates. They do not carry fee rates until a schedule is published.'),
        h('div', { class: 'scroll' }, h('table', null, h('tbody', null, upcoming.map((m) => h('tr', null, h('td', null, nice(m.date)), h('td', null, data.states[m.state].name), h('td', null, m.title), h('td', null, link('Source', m.url)))))))));
  }

  function buildAbout() {
    $('#about').replaceChildren(h('div', { class: 'card' },
      h('h2', null, 'What this is'),
      h('p', null, 'A planning estimate of US packaging EPR fees. It is not an invoice or legal advice.'),
      h('p', null, `Fee data last checked ${nice(data.meta.as_of)}. Rates come from Circular Action Alliance’s published 2027 schedules for Oregon, Colorado and California. Law summaries are paraphrased, so confirm wording in the linked source.`),
      h('p', null, 'Your entries stay in this browser. Nothing is sent anywhere.'),
      h('h3', null, 'Not modeled'),
      h('ul', null, ['Optional recycled-content, reuse and design bonuses', 'Materials a state excludes for particular products, such as drug or infant formula packaging', 'Deposit beverage containers, which are outside these fees', 'Special cases for who counts as the producer', 'Invoice timing: fees are usually based on the prior year’s supply'].map((t) => h('li', null, t)))));
  }

  function buildAll() { buildEstimate(); buildLaw(); buildForecast(); buildAbout(); }

  function show(tab) {
    hideTip();
    for (const b of document.querySelectorAll('nav button')) b.toggleAttribute('aria-current', b.dataset.tab === tab);
    for (const s of document.querySelectorAll('main section')) s.hidden = s.id !== tab;
    if (tab === 'law') buildLaw();
    if (tab === 'forecast') buildForecast();
  }
  for (const b of document.querySelectorAll('nav button')) b.addEventListener('click', () => show(b.dataset.tab));

  $('#asof').textContent = `Fee data checked ${nice(data.meta.as_of)}.`;
  buildAll();
  $('#loading').hidden = true;
  show('estimate');
})();
