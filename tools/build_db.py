"""Build data/epr.sqlite from the CSV fee schedules and the facts below.

Usage: python3 tools/build_db.py
Every fact carries a source link and the date it was last checked.
"""
import csv, hashlib, sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DB = ROOT / "data" / "epr.sqlite"
CHECKED = "2026-12-28"
CAA = "https://circularactionalliance.org/wp-content/uploads/2026/11/"

SCHEMA = """
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE states(code TEXT PRIMARY KEY, name TEXT, has_law INT, stage TEXT, stage_url TEXT,
  law TEXT, signed TEXT, law_url TEXT, regulator TEXT, regulator_url TEXT, pro TEXT,
  producer_rule TEXT, exemption_rule TEXT, penalties TEXT, pricing TEXT, pricing_note TEXT, checked_on TEXT);
CREATE TABLE schedules(id TEXT PRIMARY KEY, state TEXT, program_year INT, title TEXT, url TEXT,
  published TEXT, in_force_from TEXT, status TEXT, checked_on TEXT);
CREATE TABLE rates(id INTEGER PRIMARY KEY, schedule_id TEXT, code TEXT, category TEXT, rate REAL,
  reuse_lb REAL, ppmf_lb REAL, ppmf_unit REAL);
CREATE TABLE materials(id TEXT PRIMARY KEY, grp TEXT, name TEXT, hint TEXT, composite INT, sort INT);
CREATE TABLE material_map(material_id TEXT, state TEXT, rate_id INT, covered INT, note TEXT,
  PRIMARY KEY(material_id, state));
CREATE TABLE flat_tiers(schedule_id TEXT, unit TEXT, lower REAL, upper REAL, dues REAL, revenue_cap REAL);
CREATE TABLE exemptions(state TEXT PRIMARY KEY, revenue_under REAL, tons_under REAL, ton_unit TEXT,
  automatic INT, note TEXT, url TEXT);
CREATE TABLE milestones(state TEXT, date TEXT, title TEXT, url TEXT);
"""

ME = "https://legislature.maine.gov/statutes/38/title38sec2146.html"
ORS = "https://www.oregonlegislature.gov/bills_laws/ors/ors459A.html"
ORX = "https://oregon.public.law/statutes/ors_459A.863"
CO = "https://content.leg.colorado.gov/sites/default/files/documents/2022A/bills/2022a_1355_rer.pdf"
CA = "https://leginfo.legislature.ca.gov/faces/billPdf.xhtml?bill_id=202120220SB54&version=20210SB5494ENR"
CAR = "https://calrecycle.ca.gov/packaging/packaging-epr/"
LUSKIN = "https://innovation.luskin.ucla.edu/understanding-senate-bill-54-in-california-what-do-we-know-about-the-plastic-pollution-prevention-and-packaging-producer-responsibility-act/"
MN = "https://www.revisor.mn.gov/statutes/cite/115A.1441"
MD = "https://mgaleg.maryland.gov/2025RS/bills/sb/sb0901E.pdf"
WA = "https://lawfilesext.leg.wa.gov/biennium/2025-26/Htm/Bills/Session%20Laws/Senate/5284-S2.SL.htm"
TONKON = "https://tonkon.com/alerts/key-epr-developments-and-2027-compliance-deadlines/"

# code, name, law, signed, law_url, regulator, regulator_url, pro, producer, exemption, penalties, pricing, pricing_note
LAW_STATES = [
 ("CA","California","SB 54 (2022)","2022-06-30",CA,"CalRecycle",CAR,"Circular Action Alliance (CAA)",
  "Brand owner or licensee who manufactures the product, then brand owner or exclusive licensee, then seller or distributor.",
  "Under $1M gross sales may apply to CalRecycle for exemption from most duties (not automatic).",
  "Up to $50,000 per violation per day (from secondary summaries; statute text not opened).",
  "preliminary","2027 rates are preliminary and non-binding until CalRecycle approves the program plan. No approval found as of 2026-12-28."),
 ("CO","Colorado","HB22-1355 (2022)","2022-06-03",CO,"Dept. of Public Health and Environment","https://cdphe.colorado.gov/hm/epr-program","CAA; LPMA for petroleum and automotive",
  "Brand-owning manufacturer, then licensee, importer, first distributor. Publisher for publications; packer or shipper for shipping packaging.",
  "Under $5M gross revenue (inflation-adjusted) or under 1 ton of covered material. Governments, nonprofits and some small businesses are also exempt.",
  "First violation $5,000 plus $1,500 a day; second $10,000 plus $3,000; third $20,000 plus $6,000.",
  "final","2027 schedule. The law link is a late bill version; confirm wording against C.R.S. 25-17-701 onward."),
 ("OR","Oregon","SB 582 (2021)","2021-08-06",ORS,"Dept. of Environmental Quality","https://www.oregon.gov/deq/recycling/pages/producers-of-covered-products.aspx","CAA",
  "Brand-owning manufacturer, then licensee, importer. Shipper for shipping packaging; first seller for food serviceware; publisher for publications.",
  "Nonprofits, public bodies, gross revenue under $5M, or under 1 metric ton sold in Oregon (5 tons for beverage makers).",
  "Up to $25,000 per day for not joining a producer organization; a sales ban can be sought.",
  "final","Final 2027 schedule. Low and negative rates reflect about $80M of reserves being returned, so later years may be higher."),
 ("ME","Maine","LD 1541 (2021), amended 2025","2021-07-12",ME,"Dept. of Environmental Protection","https://content.govdelivery.com/accounts/MEDEP/bulletins/40e8676","None contracted yet",
  "Brand-owning manufacturer, then licensee, brand owner, importer, first distributor into Maine.",
  "Revenue under $2M ($5M in the first three program years), under 1 ton a year, or mostly salvage goods.",
  "$100 to $10,000 per day, higher for repeat violations.",
  "none","No rate schedule exists. The request for proposals closed August 2026 with no bids."),
 ("MN","Minnesota","HF 3911 (2024)","2024-05-21",MN,"Pollution Control Agency","https://www.revisor.mn.gov/statutes/cite/115A.1448","CAA",
  "Manufacturer, licensee, brand owner, importer, then first distributor, with e-commerce and paper rules.",
  "Under 1 ton, or global gross revenue under $2M.",
  "Up to $25,000 per day, rising to $50,000 and $100,000 (law firm summary).",
  "none","No fee rates published. Stewardship plan due October 2028."),
 ("MD","Maryland","SB 901 (2025)","2025-05-13",MD,"Dept. of the Environment","https://mgaleg.maryland.gov/mgawebsite/Legislation/Details/SB0901?ys=2025RS","CAA",
  "Brand owner or manufacturer, then licensee and importer; packager for e-commerce; publisher for publications.",
  "Under 1 ton, or global gross revenue under $2M.",
  "$5,000, then $10,000, then $20,000 after notice and 60 days to cure.",
  "none","No fee rates published."),
 ("WA","Washington","SB 5284 (2025)","2025-05-17",WA,"Dept. of Ecology","https://ecology.wa.gov/waste-toxics/reducing-recycling-waste/our-recycling-programs/recycling-reform-act","CAA",
  "Item manufacturer, then licensee or brand owner, U.S. importer, first distributor; publisher for publications.",
  "Under 1 ton, or global gross revenue under $5M.",
  "Up to $1,000 per violation per day at first, up to $10,000 after, following notice.",
  "none","CAA released early fees (reported $0.002 to $0.030 per lb in eight categories) but the official per-category rates are not loaded yet."),
]

PSI = "https://productstewardship.us/epr-laws-map/"
SPC = "https://epr.sustainablepackaging.org/policies"
OTHER = {  # no packaging EPR law
 "HI":("Needs assessment law (2025); report due end of 2027",PSI), "IL":("Needs assessment done; bills in committee",SPC),
 "MA":("Commission advised against enacting yet",SPC), "RI":("Needs assessment done; bills not passed",SPC),
 "NY":("Bill S1464A / A1749A stalled in June 2026; not law",SPC), "NJ":("S 614 and A 3744 pending; not law",SPC),
 "TN":("SB 269 / HB 600 sidelined in 2026",SPC), "NE":("LB 607 not enacted",SPC), "CT":("Study bill not passed",SPC),
 "NC":("H 882 not enacted",SPC), "MI":("HB 5902 not enacted",SPC), "WI":("Bills failed in 2026",SPC),
 "NH":("HB 1789 failed",SPC), "MO":("HB 3504 failed",SPC), "GA":("HB 1237 failed",SPC), "VT":("S 236 failed",SPC),
 "VA":("Bills failed in 2022",SPC),
}
OTHER_NAMES = dict(zip(
 "AL AK AZ AR CT DE DC FL GA HI ID IL IN IA KS KY LA MA MI MS MO MT NE NV NH NJ NM NY NC ND OH OK PA RI SC SD TN TX UT VT VA WV WI WY".split(),
 ["Alabama","Alaska","Arizona","Arkansas","Connecticut","Delaware","District of Columbia","Florida","Georgia","Hawaii","Idaho","Illinois","Indiana","Iowa","Kansas","Kentucky","Louisiana","Massachusetts","Michigan","Mississippi","Missouri","Montana","Nebraska","Nevada","New Hampshire","New Jersey","New Mexico","New York","North Carolina","North Dakota","Ohio","Oklahoma","Pennsylvania","Rhode Island","South Carolina","South Dakota","Tennessee","Texas","Utah","Vermont","Virginia","West Virginia","Wisconsin","Wyoming"]))

# state, revenue_under, tons_under, ton_unit, automatic, note, url
EXEMPT = [
 ("OR",5e6,1,"metric",1,"Gross revenue under $5M, or under 1 metric ton sold in Oregon.",ORX),
 ("CO",5e6,1,"short",1,"Gross revenue under $5M, or under 1 ton of covered material.",CO),
 ("CA",1e6,None,"short",0,"Under $1M gross sales may apply for exemption. Not automatic, so fees are still counted.",CAR),
 ("ME",2e6,1,"short",1,"Revenue under $2M ($5M in the first three program years) or under 1 ton.",ME),
 ("MN",2e6,1,"short",1,"Under 1 ton or global revenue under $2M.",MN),
 ("MD",2e6,1,"short",1,"Under 1 ton or global revenue under $2M.",MD),
 ("WA",5e6,1,"short",1,"Under 1 ton or global revenue under $5M.",WA),
]

MILESTONES = [
 ("OR","2025-07-01","Fee collection began","https://www.oregon.gov/deq/recycling/pages/producers-of-covered-products.aspx"),
 ("OR","2027-01-01","2027 fee schedule applies; half invoiced in January, half in July",CAA+"OR-2027FeeSchedule_1126.pdf"),
 ("OR","2027-05-31","Supply data due (every year)","https://www.oregon.gov/deq/recycling/pages/producers-of-covered-products.aspx"),
 ("CO","2025-07-01","Non-participants barred from selling covered packaging","https://cdphe.colorado.gov/hm/epr-program"),
 ("CO","2026-01-01","Fee collection began","https://cdphe.colorado.gov/hm/epr-program"),
 ("CO","2027-01-01","2027 dues schedule applies",CAA+"CO-2027DuesSchedule_1126.pdf"),
 ("CA","2027-01-01","Single-use plastic must be cut 10%; $500M a year mitigation fund starts (to 2037)",LUSKIN),
 ("CA","2030-01-01","Plastic reduction target rises to 20%",LUSKIN),
 ("CA","2032-01-01","25% plastic reduction and 65% plastic recycling rate",LUSKIN),
 ("MN","2028-10-01","Stewardship plan due","https://www.revisor.mn.gov/statutes/cite/115A.1451"),
 ("MN","2029-02-01","Producers pay at least 50% of net recycling cost","https://www.revisor.mn.gov/statutes/cite/115A.1455"),
 ("MN","2030-01-01","Producer cost share rises to 75%","https://www.revisor.mn.gov/statutes/cite/115A.1455"),
 ("MN","2031-01-01","Producer cost share rises to 90%","https://www.revisor.mn.gov/statutes/cite/115A.1455"),
 ("MN","2032-01-01","Packaging must be reusable, recyclable or compostable (extendable to 2040)","https://www.revisor.mn.gov/statutes/cite/115A.1448"),
 ("MD","2027-06-30","Producers register with the Department of the Environment",TONKON),
 ("MD","2028-07-01","Producer plan due; producers pay at least 50%",MD),
 ("MD","2029-07-01","Producer cost share rises to 75%",MD),
 ("MD","2030-07-01","Producer cost share rises to 90%",MD),
 ("WA","2027-05-01","Annual fees to Ecology begin",WA),
 ("WA","2028-10-01","First program plan due",WA),
 ("WA","2029-03-01","No sales by producers outside a plan",WA),
 ("WA","2030-02-15","Producers pay at least 50% of net cost",WA),
 ("WA","2031-02-15","Producer cost share rises to 75%",WA),
 ("WA","2032-02-15","Producer cost share rises to 90%",WA),
 ("ME",None,"Payments start 180 days after a stewardship contract takes effect (no contract yet)",ME),
]

# Material list. Each row: id, group, name, hint, composite, OR category, CO category, CA code.
# None = the schedule has no matching category. "-" = not covered by that state's law.
PF, RP, FP, FO, MG, WO = "Paper and cardboard","Rigid plastic","Plastic film and flexible","Foam","Metal and glass","Wood and other"
L = "Plastic Laminates and Other Flexible Plastic Packaging"
F = "HDPE (#2)/LDPE (#4) Flexible and Film Items"
PETC = "PET (#1) - Other Rigid Containers, Cups, Lids, Plates, Trays, Tubs (Clear/Natural)"
MATERIALS = [
 ("corrugated",PF,"Corrugated cardboard box","Retail or e-commerce box that reaches the consumer.",0,"Corrugated Cardboard","Corrugated Cardboard","PF9N"),
 ("corrugated_bulk",PF,"Corrugated bulk shipping box (business to business)","Outer case that stays with the retailer or distributor. Coverage of transport packaging differs by state.",0,"Corrugated Cardboard (Tertiary/transport) non-consumer","Corrugated Cardboard","PF9N"),
 ("corrugated_waxed",PF,"Waxed corrugated","Wax-coated box, often for produce.",0,None,"Waxed Corrugated Cardboard","PF8N"),
 ("paperboard",PF,"Paperboard / folding carton","Cereal-box type board, inserts and sleeves.",0,"Paperboard","Paperboard","PF10N"),
 ("paperboard_coated",PF,"Plastic-coated paperboard","Board with a plastic coating or window.",1,"Polycoated Paperboard","Polycoated Paperboard","PF17P"),
 ("kraft",PF,"Kraft paper","Brown paper bags and void fill.",0,"Kraft Paper","Kraft Paper","PF1N"),
 ("molded_pulp",PF,"Molded pulp packaging","Egg-carton style protective inserts.",0,"Other Paper Packaging","Other Paper Packaging","PF14N"),
 ("paper_laminate",PF,"Paper laminate","Paper bonded to foil or plastic layers.",1,"Other Paper Laminates","Other Paper Laminates","PF7P"),
 ("aseptic",PF,"Aseptic or gable-top carton","Juice, milk and broth cartons.",1,"Aseptic and Gable-top Cartons","Aseptic and Gable-top Cartons","PF15P"),
 ("paper_other",PF,"Other paper packaging","Paper packaging that fits no other entry.",0,"Other Paper Packaging","Other Paper Packaging","PF12N"),
 ("printed",PF,"Printed inserts and manuals","Leaflets and guides. California's law does not cover general printed paper.",0,"Paper for General Use","Paper for General Use","-"),
 ("pet_bottle_clear",RP,"PET bottle or jar, clear","Plastic #1.",0,"PET (#1) - Bottles, Jugs, and Jars (Clear/Natural)","PET (#1) - Bottles, Jugs, and Jars (Clear/Natural)","P1P"),
 ("pet_bottle_color",RP,"PET bottle or jar, colored","Plastic #1, pigmented.",0,"PET (#1) - Bottles, Jugs, and Jars (Pigmented/Color)","PET (#1) - Bottles, Jugs, and Jars (Pigmented/Color)","P2P"),
 ("pet_tray",RP,"PET tray, clamshell or cup, clear","Thermoformed plastic #1.",0,"PET (#1) - Thermoformed Containers, Cups, Plates, Trays",PETC,"P38P"),
 ("hdpe_bottle_clear",RP,"HDPE bottle or jug, natural","Plastic #2, e.g. milk jug.",0,"HDPE (#2) - Bottles, Jugs and Jars (Clear/Natural)","HDPE (#2) - Bottles, Jugs and Jars (Clear/Natural)","P6P"),
 ("hdpe_bottle_color",RP,"HDPE bottle or jug, colored","Plastic #2, pigmented.",0,"HDPE (#2) - Bottles, Jugs and Jars (Pigmented/Color)","HDPE (#2) - Bottles, Jugs and Jars (Pigmented/Color)","P7P"),
 ("hdpe_rigid",RP,"HDPE other rigid item","Plastic #2 caps, inserts and other rigid parts.",0,"HDPE (#2) - Other Rigid Items","HDPE (#2) - Other Rigid Items","P40P"),
 ("pp_bottle",RP,"PP bottle or jar","Plastic #5.",0,"PP (#5) - Bottles, Jugs and Jars","PP (#5) - Bottles, Jugs and Jars","P17P"),
 ("pp_tray",RP,"PP tub, cup or tray","Plastic #5 containers.",0,"PP (#5) - Other Rigid Containers, Cups, Plates, Trays (non-nursery)","PP (#5) - Containers, Cups, Lids, Plates, Trays, Tubs","P41P"),
 ("pp_lid",RP,"PP cap or lid","Plastic #5 closures.",0,"PP (#5) - Lids","PP (#5) - Containers, Cups, Lids, Plates, Trays, Tubs","P41P"),
 ("ps_rigid",RP,"PS rigid (not foam)","Plastic #6 solid.",0,"PS (#6) Rigid Non-Expanded","PS (#6) - Rigid Non-Expanded","P43P"),
 ("pvc_rigid",RP,"PVC rigid","Plastic #3, some blister packs.",0,"PVC (#3) - Rigid Items","PVC (#3) - Rigid Items","P11P"),
 ("rigid_other",RP,"Other or mixed rigid plastic","Rigid plastic that fits no other entry.",0,"Other/Mixed Rigid Plastic","Other/Mixed Rigid Plastic","P35P"),
 ("ldpe_film",FP,"LDPE film, bag or wrap","Plastic #4 poly bags and shrink wrap.",0,F,F,"P16P"),
 ("hdpe_film",FP,"HDPE film or bag","Plastic #2 film.",0,F,F,"P10P"),
 ("pp_film",FP,"PP / BOPP film","Single-material polypropylene film. A multi-layer bag belongs under pouches.",0,"PP (#5) Flexible and Film Items","PP (#5) Flexible and Film Items","P22P"),
 ("pouch",FP,"Multi-layer pouch or bag (e.g. PET/BOPP/PE)","Snack bags and other bonded layers. Enter the whole bag as one part.",0,L,L,"P46P"),
 ("esd",FP,"Anti-static (ESD) shielding bag","Metallized or multi-layer static-protective film. No state names ESD material, so this is our match to laminates.",0,L,L,"P33P"),
 ("pallet_wrap",FP,"Pallet wrap (business to business)","Stretch film around pallets.",0,"HDPE (#2)/LDPE (#4) (Pallet Wrap) non-consumer",F,"P16P"),
 ("eps_white",FO,"Expanded polystyrene (Styrofoam) cushioning, white","Molded foam blocks that protect products.",0,"PS (#6) White Expanded/Foamed Cushioning","PS (#6) - White Expanded/Foamed Cushioning","P42P"),
 ("eps_color",FO,"Expanded polystyrene cushioning, colored","Colored foam cushioning.",0,"PS (#6) Colored Expanded/Foamed Cushioning","PS (#6) - Colored Expanded/Foamed Cushioning","P42P"),
 ("eps_food",FO,"Polystyrene foam food container","Clamshells, cups and trays.",0,"PS (#6) Expanded/Foamed Hinged Containers, Plates, Cups, Tubs, Trays, and Other Foamed Containers","PS (#6) - Expanded/Foamed Hinged Containers, Plates, Cups, Tubs, Trays, and Other Foamed Containers","P23P"),
 ("pe_foam",FO,"Polyethylene foam (including anti-static pink foam)","The schedules have no PE foam line, so this is our match to other rigid LDPE.",0,"LDPE (#4) - Other Rigid Items","LDPE (#4) - Other Rigid Items","P14P"),
 ("al_can",MG,"Aluminum can or container","",0,"Aluminum Containers","Aluminum Containers","M1N"),
 ("al_foil",MG,"Aluminum foil or molded tray","",0,"Aluminum Foil and Molded Containers","Aluminum Foil and Molded Containers","M3N"),
 ("al_aerosol",MG,"Aluminum aerosol can","",1,"Aluminum Aerosol Containers","Aluminum Aerosol Containers","M4P"),
 ("steel_can",MG,"Steel or tin can","",0,"Steel Containers","Steel Containers","M6N"),
 ("steel_aerosol",MG,"Steel aerosol can","",1,"Steel Aerosol Containers","Steel Aerosol Containers","M7P"),
 ("glass",MG,"Glass bottle or jar","",0,"Glass Bottles and Jars & Other Containers","Glass Bottles and Jars & Other Containers","G1N"),
 ("ceramic",MG,"Ceramic","",0,"Ceramic - All Forms","Ceramic - All Forms","C1N"),
 ("wood",WO,"Wood (untreated)","Crates and other wood packaging.",0,"Wood and Other Organic Materials","Wood and Other Organic Materials","WO1N"),
]
JUDGMENT = {("esd","*"),("pe_foam","*"),("pp_lid","CO"),("corrugated_bulk","CO"),("corrugated_bulk","CA"),("pallet_wrap","CO"),("pallet_wrap","CA")}

def build():
    DB.unlink(missing_ok=True)
    db = sqlite3.connect(DB)
    db.executescript(SCHEMA)
    db.executemany("INSERT INTO meta VALUES(?,?)", [("as_of", CHECKED), ("program_year", "2027")])
    for s in LAW_STATES:
        code,name,law,signed,url,reg,reg_url,pro,producer,exemption,pen,pricing,note = s
        db.execute("INSERT INTO states VALUES(?,?,1,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
          (code,name,"Law enacted",url,law,signed,url,reg,reg_url,pro,producer,exemption,pen,pricing,note,CHECKED))
    for code, name in OTHER_NAMES.items():
        stage, url = OTHER.get(code, ("No packaging law or bill found", PSI))
        db.execute("INSERT INTO states(code,name,has_law,stage,stage_url,pricing,checked_on) VALUES(?,?,0,?,?,'no_law',?)",
          (code,name,stage,url,CHECKED))
    files = {"OR":("OR-2027FeeSchedule_1126.pdf","final"), "CO":("CO-2027DuesSchedule_1126.pdf","final"),
             "CA":("CA-2027FeeSchedule_1126-1.pdf","preliminary")}
    ids = {}
    for st,(fn,status) in files.items():
        sid = f"{st}-2027"
        db.execute("INSERT INTO schedules VALUES(?,?,2027,?,?,?,?,?,?)",
          (sid, st, f"CAA 2027 producer {'dues' if st=='CO' else 'fee'} schedule", CAA+fn, "2026-10-01",
           None if status=="preliminary" else "2027-01-01", status, CHECKED))
        with open(ROOT/"data"/f"rates_{st}_2027.csv") as f:
            for r in csv.DictReader(f):
                num = lambda v: float(v) if v != "" else None
                cur = db.execute("INSERT INTO rates(schedule_id,code,category,rate,reuse_lb,ppmf_lb,ppmf_unit) VALUES(?,?,?,?,?,?,?)",
                  (sid, r["code"], r["category"], float(r["rate"]), num(r["reuse"]), num(r["ppmf_lb"]), num(r["ppmf_unit"])))
                ids[(st, r["code"] or r["category"])] = cur.lastrowid
    for i,(mid,grp,name,hint,comp,orc,coc,cac) in enumerate(MATERIALS):
        db.execute("INSERT INTO materials VALUES(?,?,?,?,?,?)", (mid,grp,name,hint,comp,i))
        for st, key in (("OR",orc),("CO",coc),("CA",cac)):
            covered = 0 if key == "-" else 1
            rid = ids[(st,key)] if key not in (None,"-") else None   # KeyError = bad mapping
            note = "Our closest match; check the state's category definitions." if (mid,st) in JUDGMENT or (mid,"*") in JUDGMENT else ""
            db.execute("INSERT INTO material_map VALUES(?,?,?,?,?)", (mid,st,rid,covered,note))
    for unit, st, dues in (("metric","OR",(700,1300,2200,3100)), ("short","CO",(900,1800,2900,4100))):
        for (lo,hi),d in zip(((1,2.5),(2.5,5),(5,7.5),(7.5,10)), dues):
            cap = 10e6 if st=="OR" and lo>=5 else None
            db.execute("INSERT INTO flat_tiers VALUES(?,?,?,?,?,?)", (f"{st}-2027",unit,lo,hi,d,cap))
    db.executemany("INSERT INTO exemptions VALUES(?,?,?,?,?,?,?)", EXEMPT)
    db.executemany("INSERT INTO milestones VALUES(?,?,?,?)", MILESTONES)
    db.commit(); db.execute("VACUUM"); db.close()
    print("built", DB, DB.stat().st_size, "bytes")

if __name__ == "__main__":
    build()
