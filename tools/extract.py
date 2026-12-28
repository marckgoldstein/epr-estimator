"""Turn the official CAA fee schedule PDFs into data/rates_*.csv.

Usage: python3 tools/extract.py PDF_DIR OUT_DIR   (needs `pdftotext`)
Category names are listed here in the order the PDF prints them; the numbers
always come from the PDF. A row-count mismatch means the schedule changed layout
or content, and the script stops.
"""
import csv, re, subprocess, sys
from pathlib import Path

PDFS = {
    "OR": "OR-2027FeeSchedule_1126.pdf",
    "CO": "CO-2027DuesSchedule_1126.pdf",
    "CA": "CA-2027FeeSchedule_1126-1.pdf",
}
BASE_URL = "https://circularactionalliance.org/wp-content/uploads/2026/11/"

OR_NAMES = """Newspapers
Newsprint (inserts and circulars)
Magazines, Catalogs and Directories
Paper for General Use
Other Printed Materials
Glass Bottles and Jars & Other Containers
Ceramic - All Forms
Aluminum Containers
Aluminum Foil and Molded Containers
Aluminum Aerosol Containers
Aluminum - Other Forms
Steel Containers
Steel Aerosol Containers
Steel - Other Forms
Metal - Small Format
Pressurized cylinders
Aseptic and Gable-top Cartons
Kraft Paper
Corrugated Cardboard
Corrugated Cardboard (Tertiary/transport) non-consumer
Paperboard
Polycoated Paperboard
Other Paper Laminates
Other Paper Packaging - Molded Pulp Food Serviceware
Other Paper Packaging
Paper - Small Format
PET (#1) - Bottles, Jugs, and Jars (Clear/Natural)
PET (#1) - Bottles, Jugs, and Jars (Pigmented/Color)
PET (#1) - Tubs
PET (#1) - Thermoformed Containers, Cups, Plates, Trays
PET (#1) - Lids
PET (#1) - Other Rigid Items
HDPE (#2) - Bottles, Jugs and Jars (Clear/Natural)
HDPE (#2) - Bottles, Jugs and Jars (Pigmented/Color)
HDPE (#2) - Pails & Buckets
HDPE (#2) - Tubs, Nursery (plant) pots & trays
HDPE (#2) - Package Handles, Lids
HDPE (#2) - Other Rigid Items
PVC (#3) - Rigid Items
LDPE (#4) - Bottles, Jugs and Jars
LDPE (#4) - Lids
LDPE (#4) - Other Rigid Items
PP (#5) - Bottles, Jugs and Jars
PP (#5) - Tubs, Pails and Buckets, Nursery (plant) pots & trays
PP (#5) - Lids
PP (#5) - Other Rigid Containers, Cups, Plates, Trays (non-nursery)
PP (#5) - Other Rigid Items
PS (#6) Expanded/Foamed Hinged Containers, Plates, Cups, Tubs, Trays, and Other Foamed Containers
PS (#6) White Expanded/Foamed Cushioning
PS (#6) Colored Expanded/Foamed Cushioning
PS (#6) Rigid Non-Expanded
PLA, PHA, PHB - Rigid Items
Other/Mixed Rigid Plastic
HDPE (#2)/LDPE (#4) Flexible and Film Items
HDPE (#2)/LDPE (#4) (Pallet Wrap) non-consumer
PP (#5) Flexible and Film Items
PLA, PHA, PHB - Flexible and Film Items
Plastic Laminates and Other Flexible Plastic Packaging
Plastic - Small Format - PE and PP caps and lids, HDPE package handles
Plastic - Small Format
Plastic containers for automotive fluids, pesticides or other hazardous materials
Wood and Other Organic Materials""".split("\n")

CO_NAMES = """Newspapers
Newsprint (inserts and circulars)
Magazines and Catalogs & Directories
Paper for General Use
Other Printed Materials
Glass Bottles and Jars & Other Containers
Ceramic - All Forms
Aluminum Containers
Aluminum Foil and Molded Containers
Aluminum Aerosol Containers
Aluminum - Other Forms
Steel Containers
Steel Aerosol Containers
Steel - Other Forms
Metal - Small Format
Pressurized Cylinders
Aseptic and Gable-top Cartons
Kraft Paper
Corrugated Cardboard
Waxed Corrugated Cardboard
Paperboard
Polycoated Paperboard
Other Paper Laminates
Other Paper Packaging - Molded Pulp Food Serviceware
Other Paper Packaging
Paper - Small Format
PET (#1) - Bottles, Jugs, and Jars (Clear/Natural)
PET (#1) - Bottles, Jugs, and Jars (Pigmented/Color)
PET (#1) - Other Rigid Containers, Cups, Lids, Plates, Trays, Tubs (Clear/Natural)
PET (#1) - Other Rigid Containers, Cups, Lids, Plates, Trays, Tubs (Pigmented/Color)
PET (#1) - Other Rigid Items
HDPE (#2) - Bottles, Jugs and Jars (Clear/Natural)
HDPE (#2) - Bottles, Jugs and Jars (Pigmented/Color)
HDPE (#2) - Pails & Buckets
HDPE (#2) - Tubs
HDPE (#2) - Nursery (plant) pots & trays
HDPE (#2) - Squeeze Tubes
HDPE (#2) - Other Rigid Items
PVC (#3) - Rigid Items
LDPE (#4) - Bottles, Jugs and Jars
LDPE (#4) - Other Rigid Items
PP (#5) - Bottles, Jugs and Jars
PP (#5) - Containers, Cups, Lids, Plates, Trays, Tubs
PP (#5) - Nursery (plant) pots & trays
PP (#5) - Squeeze Tubes
PP (#5) - Other Rigid Items
PS (#6) - Expanded/Foamed Hinged Containers, Plates, Cups, Tubs, Trays, and Other Foamed Containers
PS (#6) - White Expanded/Foamed Cushioning
PS (#6) - Colored Expanded/Foamed Cushioning
PS (#6) - Rigid Non-Expanded
Other/Mixed Rigid Plastic
HDPE (#2)/LDPE (#4) Flexible and Film Items
PP (#5) Flexible and Film Items
Plastic Laminates and Other Flexible Plastic Packaging
Plastic - Small Format
Plastic Packaging - Hazardous or Special Products
Wood and Other Organic Materials
Paper - Certified to ASTM D8410-22
Plastic and Polymer Coated Substrates - Certified to ASTM D6868-21
Rigid Plastic - Certified to ASTM D6400-23
Flexible Plastic - Certified to ASTM D6400-23""".split("\n")

def text(path):
    return subprocess.run(["pdftotext", "-layout", str(path), "-"], check=True,
                          capture_output=True, text=True).stdout

def money(tok):
    return float(tok.replace("$", ""))

def rows_or(t):
    pat = re.compile(r"(-?\d\.\d{2,3})\s+(-?\d\.\d{2,3})\s+(-?\d\.\d{2,3})\s+(-?\d\.\d{2,3})\s*$")
    found = [m for m in (pat.search(l) for l in t.split("\n")) if m]
    check("OR", len(found), len(OR_NAMES))
    return [dict(code="", category=n, rate=money(m[4]), reuse="", ppmf_lb="", ppmf_unit="")
            for n, m in zip(OR_NAMES, found)]

def rows_co(t):
    val = r"(-?\$\d\.\d{2})"
    pat = re.compile(r"\s+".join([val] * 5) + r"\s*$")
    found = [m for m in (pat.search(l) for l in t.split("\n")) if m]
    check("CO", len(found), len(CO_NAMES))
    return [dict(code="", category=n, rate=money(m[5].replace("-$", "$-")), reuse="", ppmf_lb="", ppmf_unit="")
            for n, m in zip(CO_NAMES, found)]

def rows_ca(t):
    t = t.split("Passive Eco-Modulation")[0]
    start = t.index("25_G1N")
    body = t[start:]
    codes = re.findall(r"\b25_([A-Z]+\d+[NP])\b", body)
    values = []
    for line in body.split("\n"):
        v = re.findall(r"\$\d\.\d+", line)
        if v and "$/" not in line:
            values.append([money(x) for x in v])
    check("CA", len(values), len(codes))
    names = ca_names(body)
    out = []
    for c, v in zip(codes, values):
        if len(v) != (4 if c.endswith("P") else 1):
            raise SystemExit(f"CA {c}: unexpected column count {v}")
        v = v + [""] * (4 - len(v))
        out.append(dict(code=c, category=names[c], rate=v[0], reuse=v[1], ppmf_lb=v[2], ppmf_unit=v[3]))
    return out

def ca_names(body):
    """Category text following each CA code, up to the next code."""
    names = {}
    parts = re.split(r"\b25_([A-Z]+\d+[NP]) - ", body)
    for code, chunk in zip(parts[1::2], parts[2::2]):
        words = []
        for line in chunk.split("\n"):
            if re.search(r"©|Schedule|Program Year|Fees\b|\$/|components|Reporting Category|Material Class|Investment|^\s*2027", line):
                break
            line = re.sub(r"\$\d\.\d+", "", line)
            line = re.sub(r"^\s*(Glass|Ceramic|Metal( Cont’d)?|Paper/Fiber(?! -)|Cont’d|Plastic - (Rigid|Flexible|Other)|Wood and Other|Organic Materials)(?=\s{2,}|$)", "", line)
            line = line.strip()
            if line:
                words.append(line)
        name = re.sub(r"\s+", " ", " ".join(words))
        name = re.sub(r"( Glass| Ceramic| Metal| Cont’d| Plastic - Flexible| Plastic - Other)+$", "", name)
        names[code] = name
    return names

def check(state, got, want):
    if got != want:
        raise SystemExit(f"{state}: PDF has {got} rate rows, expected {want}. Review the schedule by hand.")

def extract(pdf_dir, out_dir):
    for state, fn in PDFS.items():
        rows = {"OR": rows_or, "CO": rows_co, "CA": rows_ca}[state](text(Path(pdf_dir) / fn))
        with open(Path(out_dir) / f"rates_{state}_2027.csv", "w", newline="") as f:
            w = csv.DictWriter(f, fieldnames=list(rows[0]), lineterminator="\n")
            w.writeheader()
            w.writerows(rows)
        print(state, len(rows), "rows")

if __name__ == "__main__":
    extract(sys.argv[1], sys.argv[2])
