-- Orange County, California: the third market.
--
-- Programs arrive through load_data.py with state CA (see its STATES entry);
-- this adds what their income tests need. HUD's Orange County limits come from
-- the fetch-hud-limits workflow (FIPS 06059 -> CA-ORANGE). California's state
-- median income table is loaded from data/income_limits_ca_smi_2026.csv.

insert into income_standards (standard_id, name, publisher, basis, notes, source_url, proportional,
                              published_when, effective_when) values
    ('CA-SMI', 'California State Median Income', 'California Department of Community Services and Development', 'SMI',
     'Basis for California LIHEAP (60% SMI) and the utility programs that key off it. Distinct from OR-SMI and '
     'MN-SMI: a "60% SMI" test is a different dollar figure in each state.',
     'https://www.csd.ca.gov/Pages/LIHEAP-Income-Eligibility.aspx', true,
     'Each program year, posted by CSD', 'Start of the CSD program year')
on conflict (standard_id) do nothing;

insert into income_areas (area_id, name, area_type, state_code, county_fips) values
    ('CA',        'California',           'state',  'CA', null),
    ('CA-ORANGE', 'Orange County, CA',    'county', 'CA', '06059')
on conflict (area_id) do nothing;
