import io
import os
import sys

from pypdf import PdfWriter

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
import audit_forms as af  # noqa: E402

ROOT = os.path.join(os.path.dirname(__file__), '..', '..')


def flat_pdf():
    writer = PdfWriter()
    writer.add_blank_page(width=200, height=200)
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


def test_fillable_pdf():
    with open(os.path.join(ROOT, 'web/forms/mn-energy-programs-application-2025-26.pdf'), 'rb') as f:
        kind, names = af.audit_bytes(f.read())
    assert kind == 'fillable_pdf' and 'PrimaryFirstName' in names


def test_flat_pdf():
    assert af.audit_bytes(flat_pdf())[0] == 'flat_pdf'


def test_combined_application_is_flat():
    with open(os.path.join(ROOT, 'web/forms/mn-combined-application-dhs5223.pdf'), 'rb') as f:
        assert af.audit_bytes(f.read())[0] == 'flat_pdf'


def test_html_page_is_web_application():
    assert af.audit_bytes(b'<!DOCTYPE html><html>apply</html>', 'text/html')[0] == 'web_application'


def test_unreachable_is_unknown():
    def opener(*_a, **_k):
        raise OSError('down')
    assert af.audit_url('https://example.invalid/form.pdf', opener)[0] == 'unknown'


def test_mapped_program_gets_form_route():
    maps = {'f.pdf': {'form_file': 'f.pdf', 'programs': ['EAP-PH-01']}}
    assert af.route_for('EAP-PH-01', 'https://x/f.pdf', 'fillable_pdf', maps) == ('form', 'f.pdf', None)


def test_fillable_without_field_map_stays_packet():
    assert af.route_for('XCEL-LUAC-10', 'https://x/l.pdf', 'fillable_pdf', {})[0] == 'packet'


def test_web_application_gets_link_route():
    assert af.route_for('P', 'https://apply.example', 'web_application', {}) == ('link', None, 'https://apply.example')


def test_repo_field_maps_match_their_pdfs():
    maps = af.load_field_maps(os.path.join(ROOT, af.FIELD_MAP_DIR))
    assert maps, 'expected at least one field map'
    assert af.audit_mirrors(maps, os.path.join(ROOT, af.MIRROR_DIR)) == []


def test_field_maps_never_fill_ssn_or_account_numbers():
    maps = af.load_field_maps(os.path.join(ROOT, af.FIELD_MAP_DIR))
    for spec in maps.values():
        for pdf_field in spec['fields']:
            assert 'ssn' not in pdf_field.lower() and 'acctno' not in pdf_field.lower(), pdf_field
