// Run with: deno test tests/
import { assert } from 'jsr:@std/assert@1';
import { isNonResidential, normalizeListing } from '../web/housing.js';

// Real records from the Range feed (Medford, Grants Pass, Ashland, Roseburg).
const commercial = [
  { property_name: 'Beautiful class A office in prime location- 925 Town Centre', property_type: 'OTHER', description: 'Centrally located, this versatile space' },
  { property_name: 'Great Office Space with lots of light!', property_type: 'APARTMENT', beds: 2, description: 'This cute office has 2 rooms' },
  { property_name: '1550 Biddle Rd Unit 1550-D', property_type: 'OTHER', beds: 0, description: 'AVAILABLE NOW!!! ***MOVE-IN SPECIAL: FIRST FULL MONTH FREE W/ 3–5 YR LEASE***' },
  { property_name: '850 Beatty St', property_type: 'OTHER', beds: 0, description: 'Great Space Available Now!! Commercial/retail/service space for lease.' },
  { property_name: 'Garage/Shop Area and Storage Space - Ready Now!', property_type: 'OTHER' },
  { property_name: 'COMMERICIAL BUILDING FOR LEASE IN GREAT LOCATION', property_type: 'OTHER', description: 'Excellent lease opportunity in Grants Pass.' },
  { property_name: '4040 Highland Ave Unit D-F', property_type: 'OTHER', beds: 0, description: 'One 2400 sq ft bay and one 1600 sq ft bay are available in Phipps Industrial Park' },
  { property_name: 'Turnkey Restaurant in Prime Ashland Location', property_type: 'OTHER' },
  { property_name: 'Professional Office in Central Ashland Location', property_type: 'OTHER' },
  { property_name: '3,000 SQ FT Mixed Use Shop + Office (Roseburg MU-3 Zoning)', property_type: 'OTHER' },
  { property_name: '1541 NE F St', property_type: 'OTHER', beds: 0, description: 'MOVE-IN SPECIAL! One month free rent with three year lease' },
  { property_name: 'Anything', category: 'commercial' },
];
const homes = [
  { property_name: '3 Bed, 1.5 Bath Townhouse Close to Schools and Medical - Medford', property_type: 'TOWNHOUSE', beds: 3 },
  { property_name: '1 Bedroom + Office/Craft Room, 1.5 bath Condo in Mountain Meadows Comm', property_type: 'CONDO', beds: 1 },
  { property_name: '2210 E Barnett Rd Suite 7', property_type: 'TOWNHOUSE', beds: 2, description: 'Super cute and clean townhome!' },
  { property_name: '2285 Poplar Dr', property_type: 'OTHER', beds: 2, description: 'Near the commercial district and shopping.' },
  { property_name: 'Twin Pines RV Park - Long Term RV Spaces', property_type: 'OTHER' },
  { property_name: 'Studio', property_type: 'APARTMENT', description: 'located near lots of shopping and food' },
  { property_name: 'Spacious townhome', category: 'Residential' },
  { property_name: '323 Commercial St', property_type: 'OTHER', description: '1-bedroom apartments in this apartment building.' },
  { property_name: '1625 Camp Baker Rd #4', property_type: 'APARTMENT', description: 'a compact home: a queen-sized bed, 2 bunk beds (or great storage space)' },
];

Deno.test('office, retail, warehouse and long-lease commercial space is dropped', () => {
  for (const r of commercial) {
    assert(isNonResidential(r), r.property_name);
    assert(normalizeListing({ ...r, address: '1 Main St' }) === null, r.property_name);
  }
});

Deno.test('homes stay, including ones that mention offices or commercial areas', () => {
  for (const r of homes) assert(!isNonResidential(r), r.property_name);
});
