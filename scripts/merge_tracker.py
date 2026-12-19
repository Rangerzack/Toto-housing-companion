#!/usr/bin/env python3
"""
Adds researched programs from the eligibility tracker to a market matrix.

The tracker (Google Sheet, one tab per market) is exported as CSV with the
same two header rows as the matrices in data/. This script appends the rows
the matrix does not already have and writes the result, ready for the
load-data workflow:

    python scripts/merge_tracker.py <tracker-tab.csv> <matrix.csv|-> <out.csv>

Pass "-" as the matrix to start a new market from the tracker alone.

Rules:
  * Rows already in the matrix are kept exactly as they are. The matrix
    carries hand fixes (the 13 MN cell fixes, the Oregon reverification) that
    the tracker does not, so its version always wins.
  * A tracker row whose programme NAME matches one already in the matrix is
    the same programme under another id, and is skipped (and reported), so
    results never show one programme twice.
  * RANGE-* rows are Range Lab directory listings nobody has researched yet.
    They are skipped unless --include-leads is given, and when included they
    are labelled NOT VERIFIED so the matcher never counts them as tested.
"""
import argparse
import csv
import re
import sys


def read(path):
    with open(path, newline='', encoding='utf-8-sig') as f:
        rows = list(csv.reader(f))
    return rows[0], rows[1], rows[2:]


# The same programme under a second id, which a name match cannot catch because
# the tracker and the matrix word the name differently. Checked by reading both
# rows: same administrator, same service, same intake.
SAME_AS = {
    'CHAR-OHRA-NAV-JACKSON': 'OHRA-NAV-OR-001',
    'CHAR-SALVARMY-MEDFORD-JACKSON': 'SALVATIONARMY-MEDFORD-OR-001',
    'CHAR-SVDP-MEDFORD-JACKSON': 'SVDP-MEDFORD-OR-001',
    'HO-REHAB-09': 'HRA-MHFA-38',
}


def norm(name):
    return re.sub(r'[^a-z0-9]+', ' ', (name or '').lower()).strip()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('tracker')
    ap.add_argument('matrix')
    ap.add_argument('out')
    ap.add_argument('--include-leads', action='store_true')
    args = ap.parse_args()

    t_groups, t_hdr, t_rows = read(args.tracker)
    if args.matrix == '-':
        # A new market keeps the tracker's own columns, minus the sheet-only
        # "Domain" grouping column.
        groups = [g for g, h in zip(t_groups, t_hdr) if h != 'Domain']
        hdr = [h for h in t_hdr if h != 'Domain']
        rows = []
    else:
        groups, hdr, rows = read(args.matrix)
        for i, h in enumerate(t_hdr):
            if h and h != 'Domain' and h not in hdr:
                hdr.append(h)
                groups.append('')
        width = len(hdr)
        groups = groups + [''] * (width - len(groups))
        rows = [r + [''] * (width - len(r)) for r in rows]

    t_idx = {h: i for i, h in enumerate(t_hdr)}
    m_idx = {h: i for i, h in enumerate(hdr)}
    tg = lambda r, c: r[t_idx[c]].strip() if c in t_idx and t_idx[c] < len(r) else ''

    have_ids = {r[m_idx['Program ID']].strip() for r in rows}
    have_names = {norm(r[m_idx['Program Name']]): r[m_idx['Program ID']] for r in rows}

    added, same_name, leads = [], [], 0
    for r in t_rows:
        pid = tg(r, 'Program ID')
        if not pid or pid in have_ids:
            continue
        if pid.startswith('RANGE-') and not args.include_leads:
            leads += 1
            continue
        name = norm(tg(r, 'Program Name'))
        if SAME_AS.get(pid) in have_ids:
            same_name.append((pid, SAME_AS[pid]))
            continue
        if name in have_names:
            same_name.append((pid, have_names[name]))
            continue
        out = [''] * len(hdr)
        for h, i in m_idx.items():
            out[i] = tg(r, h)
        if pid.startswith('RANGE-') and not out[m_idx['Research Confidence']]:
            out[m_idx['Research Confidence']] = 'NOT VERIFIED (Range Lab directory listing)'
        rows.append(out)
        have_ids.add(pid)
        have_names[name] = pid
        added.append(pid)

    with open(args.out, 'w', newline='', encoding='utf-8') as f:
        w = csv.writer(f)
        w.writerow(groups)
        w.writerow(hdr)
        w.writerows(rows)

    print(f'{args.out}: {len(rows)} rows ({len(added)} added from the tracker)')
    if same_name:
        print(f'  skipped {len(same_name)} already loaded under another id:')
        for pid, other in same_name:
            print(f'    {pid} = {other}')
    if leads:
        print(f'  skipped {leads} unresearched RANGE-* listings (use --include-leads)')


if __name__ == '__main__':
    sys.exit(main())
