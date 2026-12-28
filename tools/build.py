"""Bundle everything into one HTML file.

It is written twice: dist/epr-estimator.html (to download and double-click) and
index/index.html (the page GitHub Pages serves; the root index.html forwards to it).

Usage: python3 tools/build_db.py && python3 tools/build.py
"""
import base64
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
read = lambda p: (ROOT / p).read_text(encoding="utf-8")
b64 = lambda p: base64.b64encode((ROOT / p).read_bytes()).decode()

def script(text):
    return text.replace("</script", "<\\/script")

html = read("src/index.html")
for marker, value in {
    "/*CSS*/": read("src/app.css"),
    "/*SQLJS*/": script(read("vendor/sql-wasm.js")),
    "/*DATA*/": f'const EPR_WASM="{b64("vendor/sql-wasm.wasm")}";const EPR_DB="{b64("data/epr.sqlite")}";',
    "/*CALC*/": script(read("src/calc.js")),
    "/*APP*/": script(read("src/app.js")),
}.items():
    html = html.replace(marker, value, 1)
for name in ("dist/epr-estimator.html", "index/index.html"):
    out = ROOT / name
    out.parent.mkdir(exist_ok=True)
    out.write_text(html, encoding="utf-8")
    print("built", out, out.stat().st_size, "bytes")
