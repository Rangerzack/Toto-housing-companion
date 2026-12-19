import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('load_data', ROOT / 'scripts' / 'load_data.py')
ld = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ld)


def test_orange_county_rows_attach_to_orange():
    for text in ['Orange (CA)', 'Orange (SCE service territory)', 'Orange (CA) - City of Anaheim only',
                 'All California counties, including Orange County']:
        assert ('Orange', 'CA') in ld.parse_counties(text, 'CA'), text


def test_california_wide_program_reaches_orange():
    assert ('Orange', 'CA') in ld.parse_counties('All California counties', 'CA')


def test_tracker_reference_rows_are_inactive():
    for category in ['Utility Provider (reference)', 'Telecom Discount — TERMINATED',
                     'DUPLICATE - see NAV-211OC-35', 'FHPAP rent assistance (cross-reference)',
                     'Reference - program not available (negative row)',
                     'Homeownership - city DPA (NOT OFFERED) -- reference/negative row']:
        assert ld.inactive_reason_for(category) is not None, category


def test_seasonal_closure_stays_active():
    assert ld.inactive_reason_for('Utility crisis fund', 'CLOSED for FFY26; reopens 2026-10-01') is None


def test_california_smi_programs_use_california_table():
    assert ld.income_standard_for('60% of State Median Income', 'Utility', 'CA') == ('CA-SMI', 'CA')
