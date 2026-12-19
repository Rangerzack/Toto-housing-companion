#!/usr/bin/env python3
"""
Replaces affordable_properties with data/affordable_properties.csv.

    SUPABASE_DB_URL=postgresql://... python scripts/load_affordable.py [csv]

The CSV is built from the Oregon and Minnesota Affordable Rental Housing
Databases: general affordable and mixed-income rentals in the counties Toto
serves. Care facilities, referral-only units, buildings still in development
and possibly-expired tax credit properties are left out.
"""
import csv
import os
import sys

import psycopg2
from psycopg2.extras import execute_values

COLUMNS = [
    'property_id', 'state_code', 'county', 'city', 'property_name', 'street_address', 'zip',
    'directory_class', 'program_categories', 'population_served', 'senior_only',
    'disability_focus', 'income_tier_pct', 'income_tier_basis', 'rent_type', 'total_units',
    'bedroom_mix', 'waitlist_status', 'waitlist_estimate', 'application_url',
    'application_method', 'phone', 'email', 'webpage', 'how_to_monitor', 'last_checked',
    'lat', 'lng',
]


def value(column, raw):
    raw = (raw or '').strip()
    if column in ('senior_only', 'disability_focus'):
        return raw.lower() == 'true'
    if column in ('income_tier_pct', 'lat', 'lng'):
        try:
            return float(raw)
        except ValueError:
            return None
    if column == 'total_units':
        return int(raw) if raw.isdigit() else None
    if column == 'last_checked':
        return raw[:10] or None
    if column == 'application_url' and not raw.startswith('https://'):
        return None
    return raw or None


def rows(path):
    with open(path, newline='', encoding='utf-8') as f:
        for r in csv.DictReader(f):
            yield tuple(value(c, r.get(c)) for c in COLUMNS)


def main():
    path = sys.argv[1] if len(sys.argv) > 1 else 'data/affordable_properties.csv'
    data = list(rows(path))
    conn = psycopg2.connect(os.environ['SUPABASE_DB_URL'])
    with conn, conn.cursor() as cur:
        cur.execute('delete from affordable_properties')
        execute_values(cur, f"insert into affordable_properties ({', '.join(COLUMNS)}) values %s", data)
        cur.execute('select state_code, count(*) from affordable_properties group by 1 order by 1')
        for state, n in cur.fetchall():
            print(f'{state}: {n} properties')
    print(f'loaded {len(data)} rows')


if __name__ == '__main__':
    main()
