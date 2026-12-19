#!/usr/bin/env python3
"""Audits application forms and records each program's delivery route.

For every form URL in the catalogue (and every mirrored PDF in web/forms/):

  fillable_pdf     a PDF with AcroForm fields
  flat_pdf         a PDF with no fields (print and fill by hand)
  web_application  an HTML page (the program's own online application)
  unknown          unreachable or anything else

Then sets program_delivery.route for each program:

  form    a field map exists in data/form_field_maps/ for its fillable PDF
  link    its form URL is a web application page
  packet  everything else (Toto builds a PDF packet)

A fillable PDF with no field map stays a packet: filling an unmapped form
would put the wrong answers in the wrong boxes.

    SUPABASE_DB_URL=... python scripts/audit_forms.py          # audit + write
    python scripts/audit_forms.py --dry-run                     # mirrors only
"""
import glob
import io
import json
import os
import sys
import urllib.request

from pypdf import PdfReader

FIELD_MAP_DIR = 'data/form_field_maps'
MIRROR_DIR = 'web/forms'
USER_AGENT = 'Toto-form-audit/1.0 (+https://rangerzack.github.io/Toto-housing-companion/)'


def audit_bytes(body, content_type=''):
    """Classifies a response body. Returns (kind, field_names)."""
    if body[:5] == b'%PDF-' or 'pdf' in content_type.lower():
        try:
            fields = PdfReader(io.BytesIO(body)).get_fields() or {}
        except Exception:
            return 'unknown', []
        names = sorted(fields)
        return ('fillable_pdf' if names else 'flat_pdf'), names
    head = body[:2048].lower()
    if 'html' in content_type.lower() or b'<html' in head or b'<!doctype html' in head:
        return 'web_application', []
    return 'unknown', []


def audit_url(url, opener=urllib.request.urlopen):
    try:
        request = urllib.request.Request(url, headers={'User-Agent': USER_AGENT})
        with opener(request, timeout=30) as response:
            return audit_bytes(response.read(), response.headers.get('Content-Type', ''))
    except Exception:
        return 'unknown', []


def load_field_maps(directory=FIELD_MAP_DIR):
    maps = {}
    for path in sorted(glob.glob(os.path.join(directory, '*.json'))):
        with open(path, encoding='utf-8') as f:
            spec = json.load(f)
        maps[spec['form_file']] = spec
    return maps


def check_field_map(spec, field_names):
    """Every mapped or blanked field must exist on the PDF. Returns problems."""
    present = set(field_names)
    named = list(spec.get('fields', {})) + list(spec.get('leave_blank', []))
    return [f'{spec["form_file"]}: no field named {name!r}' for name in named if name not in present]


def route_for(program_id, form_url, url_kind, maps):
    """(route, form_file, link_url) for one program."""
    for spec in maps.values():
        if program_id in spec.get('programs', []):
            return 'form', spec['form_file'], None
    if form_url and url_kind == 'web_application':
        return 'link', None, form_url
    return 'packet', None, None


def audit_mirrors(maps, mirror_dir=MIRROR_DIR):
    problems = []
    for path in sorted(glob.glob(os.path.join(mirror_dir, '*.pdf'))):
        with open(path, 'rb') as f:
            kind, names = audit_bytes(f.read())
        name = os.path.basename(path)
        print(f'{name:50} {kind:16} {len(names)} fields')
        if name in maps:
            if kind != 'fillable_pdf':
                problems.append(f'{name}: has a field map but is {kind}')
            problems += check_field_map(maps[name], names)
    for name in maps:
        if not os.path.exists(os.path.join(mirror_dir, name)):
            problems.append(f'{name}: field map has no mirrored PDF')
    return problems


def write_results(conn, maps, opener=urllib.request.urlopen):
    with conn.cursor() as cur:
        cur.execute('select program_id, form_url from forms where form_url is not null')
        rows = cur.fetchall()
        kinds = {}
        for _, url in rows:
            if url not in kinds:
                kind, names = audit_url(url, opener)
                kinds[url] = kind
                cur.execute(
                    'insert into form_audit (form_url, form_kind, field_count, audited_at) '
                    'values (%s, %s, %s, now()) on conflict (form_url) do update set '
                    'form_kind = excluded.form_kind, field_count = excluded.field_count, '
                    'audited_at = now()', (url, kind, len(names)))
        cur.execute('delete from form_field_map')
        for spec in maps.values():
            for pdf_field, profile_field in spec.get('fields', {}).items():
                cur.execute('insert into form_field_map (form_file, pdf_field, profile_field) '
                            'values (%s, %s, %s)', (spec['form_file'], pdf_field, profile_field))
            for pdf_field in spec.get('leave_blank', []):
                cur.execute('insert into form_field_map (form_file, pdf_field, profile_field) '
                            'values (%s, %s, null)', (spec['form_file'], pdf_field))
        cur.execute('select program_id from programs')
        by_program = {pid: None for (pid,) in cur.fetchall()}
        for pid, url in rows:
            if by_program.get(pid) is None or kinds.get(url) == 'web_application':
                by_program[pid] = url
        counts = {}
        for pid, url in by_program.items():
            route, form_file, link = route_for(pid, url, kinds.get(url), maps)
            counts[route] = counts.get(route, 0) + 1
            cur.execute(
                'insert into program_delivery (program_id, route, form_file, link_url) '
                'values (%s, %s, %s, %s) on conflict (program_id) do update set '
                'route = excluded.route, form_file = excluded.form_file, link_url = excluded.link_url '
                "where program_delivery.route not in ('direct', 'referral')",
                (pid, route, form_file, link))
    conn.commit()
    return counts


def main():
    maps = load_field_maps()
    problems = audit_mirrors(maps)
    if problems:
        print('\n'.join(problems))
        sys.exit(1)
    if '--dry-run' in sys.argv:
        return
    db_url = os.environ.get('SUPABASE_DB_URL')
    if not db_url:
        print('Set SUPABASE_DB_URL, or pass --dry-run to audit the mirrors only.')
        sys.exit(1)
    import psycopg2
    conn = psycopg2.connect(db_url)
    try:
        print('routes:', write_results(conn, maps))
    finally:
        conn.close()


if __name__ == '__main__':
    main()
