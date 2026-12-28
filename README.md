# EPR Fee Estimator

Estimates US packaging EPR fees by product line and state. Runs entirely in the browser.

**Use it online:** https://marckgoldstein.github.io/epr-estimator/ (once GitHub Pages is switched on: Settings, Pages,
"Deploy from a branch", branch `main`, folder `/ (root)`).

**Use it offline:** open `dist/epr-estimator.html`. No install, server or login.

## Layout
| Path | What it is |
|---|---|
| `index.html`, `index/` | The website. The root page forwards to the built app in `index/`. |
| `data/rates_*.csv` | Fee rates extracted from the official PDFs. Compare these with the source. |
| `tools/build_db.py` | State facts, material matching, dates and links. Builds `data/epr.sqlite`. |
| `src/` | `calc.js` (arithmetic), `app.js` (screens), `app.css`, `index.html`. |
| `vendor/` | sql.js 1.14.1 (MIT), SQLite compiled to WebAssembly. |

## Rebuild and check
Commit the rebuilt `index/` and `dist/` files, since the website serves them as committed.

    python3 tools/reconcile.py      # do stored rates still match the published schedules?
    python3 tools/build_db.py && python3 tools/build.py
    node --test tests/calc.test.js

## Adding a new schedule
Add the PDF name and category list in `tools/extract.py`, run it, add the schedule in
`tools/build_db.py`, then set `CHECKED` to the day you verified it.

## Known limits
- 2027 rates only, for Oregon, Colorado and California (preliminary).
- Washington, Maine, Minnesota and Maryland show "Not Yet Priced".
- Optional eco-modulation bonuses and product-specific exclusions are not modeled.
- Matching your material to each state's category is our judgment where marked.
- Reuse terms for CAA's schedules have not been confirmed. Check before publishing this widely.
