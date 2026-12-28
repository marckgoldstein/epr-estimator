"""Check that the stored fee rates still match the published CAA schedules.

Usage: python3 tools/reconcile.py
Downloads each schedule, extracts it again and compares it with data/*.csv.
Exit code 0 means they match. It cannot see a *new* file published at a new
address, so also check the CAA state pages for newer schedules.
"""
import csv, sys, tempfile, urllib.request
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
from extract import BASE_URL, PDFS, extract

ROOT = Path(__file__).resolve().parent.parent

def read(path):
    with open(path) as f:
        return {(r["code"] or r["category"]): r for r in csv.DictReader(f)}

def main():
    with tempfile.TemporaryDirectory() as tmp:
        for fn in PDFS.values():
            req = urllib.request.Request(BASE_URL + fn, headers={"User-Agent": "epr-reconcile"})
            with urllib.request.urlopen(req, timeout=60) as r:
                (Path(tmp) / fn).write_bytes(r.read())
        extract(tmp, tmp)
        differences = 0
        for state in PDFS:
            name = f"rates_{state}_2027.csv"
            old, new = read(ROOT / "data" / name), read(Path(tmp) / name)
            for key in sorted(old.keys() | new.keys()):
                if old.get(key) != new.get(key):
                    differences += 1
                    print(f"{state} CHANGED {key}: stored={old.get(key)} published={new.get(key)}")
    print("Schedules match the stored rates." if not differences else f"{differences} difference(s).")
    return 1 if differences else 0

if __name__ == "__main__":
    sys.exit(main())
