"""Build data/affordable_properties.csv from Range Lab's affordable rental databases.

Usage: build_affordable.py <out.csv> <Oregon_Affordable_Rentals_Database.xlsx> <Minnesota_Affordable_Rentals_Database.xlsx>
Keeps general and mixed-income properties statewide (the site fetches only the
person's counties). Income tier: highest % in the published unit mix, else 80%
for HUD/USDA/public housing, 60% for tax credit, else blank (shown as possible).
"""
import openpyxl, csv, re, sys
KEEP = {'General affordable rental', 'Mixed-income (affordable units in market-rate building)'}
ASSISTED = re.compile(r'HUD|public housing|USDA|811|202', re.I)
def s(v): return '' if v is None else str(v).strip()
def pub(v):
    v = s(v)
    return '' if re.match(r'not (published|verified)', v, re.I) else v
def tier(r):
    pcts = [int(p) for p in re.findall(r'(\d{2})\s*%', s(r.get('ami_unit_mix')))]
    if pcts: return str(max(pcts)), 'published unit mix'
    cats = s(r.get('program_categories'))
    if ASSISTED.search(cats): return '80', 'program rule (assisted housing serves up to 80% AMI)'
    if re.search(r'LIHTC|tax credit', cats, re.I): return '60', 'program rule (tax credit units serve up to 60% AMI)'
    return '', ''
SENIOR = re.compile(r'elderly|senior|\b55\+|\b62\+|older adult', re.I)
DISAB = re.compile(r'disab', re.I)
out, seen = [], set()
for f, st in [(sys.argv[2], 'OR'), (sys.argv[3], 'MN')]:
    rows = openpyxl.load_workbook(f, read_only=True)['Properties'].iter_rows(values_only=True)
    h = next(rows)
    for raw in rows:
        r = dict(zip(h, raw))
        if not r.get('property_id') or s(r.get('directory_class')) not in KEEP or not s(r.get('county')): continue
        if r['property_id'] in seen: continue
        seen.add(r['property_id'])
        pop = s(r.get('population_served'))
        t, basis = tier(r)
        out.append({'property_id': s(r['property_id']), 'state_code': st, 'county': s(r['county']), 'city': s(r['city']),
            'property_name': s(r['property_name']), 'street_address': pub(r['street_address']), 'zip': s(r['zip']),
            'directory_class': s(r['directory_class']), 'program_categories': s(r['program_categories']),
            'population_served': pop, 'senior_only': str((bool(SENIOR.search(pop)) and not re.search(r'family|general|partially|not eld', pop, re.I)) or bool(SENIOR.search(s(r['property_name'])))),
            'disability_focus': str(bool(re.search(r'disab|handicap|mentally|811', pop, re.I)) and not re.search(r'not eld|partially|elderly', pop, re.I)),
            'income_tier_pct': t, 'income_tier_basis': basis, 'rent_type': re.split(r' \(likely\)|\s*\(', s(r.get('rent_type')))[0],
            'total_units': str(int(float(r['total_units']))) if s(r.get('total_units')).replace('.','',1).isdigit() else '', 'bedroom_mix': pub(r.get('bedroom_mix')),
            'waitlist_status': s(r.get('waitlist_status')) or 'unknown', 'waitlist_estimate': '' if re.match(r'not (published|verified)', s(r.get('waitlist_estimate')), re.I) else s(r.get('waitlist_estimate')),
            'application_url': s(r.get('application_url')), 'application_method': s(r.get('application_method')),
            'phone': s(r.get('leasing_phone')), 'email': s(r.get('leasing_email')), 'webpage': s(r.get('official_property_webpage')),
            'how_to_monitor': s(r.get('how_to_monitor_openings')), 'last_checked': s(r.get('last_checked'))[:10],
            'lat': s(r.get('latitude')), 'lng': s(r.get('longitude'))})
w = csv.DictWriter(open(sys.argv[1], 'w', newline=''), fieldnames=list(out[0].keys())); w.writeheader(); w.writerows(out)
print(len(out))
