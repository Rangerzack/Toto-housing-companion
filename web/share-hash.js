// Share links: the screener's answers encoded in the URL hash (#a=...), so a
// result can be sent to someone or reopened without an account. Used by the
// screener (app.js) and the Toto hub (hub/hub.js); one encoding, one decoder.
import { STATES } from './config.js?v=__BUILD__';

export const HELP_VALUES = ['rental', 'staying', 'buying', 'utility'];
// Links minted before the multi-select help step keep working.
const LEGACY_HELP = { finding: 'rental' };

export function encodeShareHash(answers) {
  const circs = Object.keys(answers.circumstances).filter((k) => answers.circumstances[k]);
  return (
    '#a=' +
    [
      answers.state,
      answers.counties.join('+'),
      answers.help.join('+'),
      answers.situation || 'x',
      answers.householdSize,
      answers.income ?? 'x',
      circs.join('+') || 'x',
      answers.bedrooms ?? 'x',
      answers.maxRent ?? 'x',
      answers.bathrooms ?? 'x',
    ]
      .map(encodeURIComponent)
      .join('/')
  );
}

const BEDROOM_VALUES = ['any', '0', '1', '2', '3', '4'];
const BATHROOM_VALUES = ['any', '1', '2', '3'];

export function decodeShareHash(hash) {
  const match = /^#a=(.+)$/.exec(hash || '');
  if (!match) return null;
  const parts = match[1].split('/').map(decodeURIComponent);
  // Links have grown over time: 7 parts predates the bedrooms question,
  // 8 predates max rent and bathrooms. All still decode.
  if (parts.length < 7 || parts.length > 10) return null;
  const [state, countyRaw, helpRaw, situationRaw, size, income, circs, bedroomsRaw, maxRentRaw, bathroomsRaw] = parts;
  const config = STATES.find((s) => s.code === state);
  // The county slot may name several local-area counties.
  const countyRows = countyRaw
    .split('+')
    .map((name) => config?.counties.find((c) => c.name === name))
    .filter(Boolean);
  const countyRow = countyRows[0];
  const help = helpRaw
    .split('+')
    .map((h) => LEGACY_HELP[h] || h)
    .filter((h) => HELP_VALUES.includes(h));
  if (!config || !countyRow || !help.length) return null;
  let situation = situationRaw === 'x' ? null : situationRaw;
  if (situation === 'buying' && !help.includes('buying')) help.push('buying');
  if (!['renting', 'homeowner'].includes(situation)) situation = null;
  return {
    state,
    counties: countyRows.map((c) => c.name),
    areaIds: countyRows.map((c) => c.areaId),
    county: countyRow.name,
    areaId: countyRow.areaId,
    statewideAreaId: config.statewideAreaId,
    help,
    situation,
    bedrooms:
      bedroomsRaw && bedroomsRaw !== 'x' && BEDROOM_VALUES.includes(bedroomsRaw)
        ? bedroomsRaw
        : null,
    maxRent:
      maxRentRaw && maxRentRaw !== 'x' && Number(maxRentRaw) > 0 ? Number(maxRentRaw) : null,
    bathrooms:
      bathroomsRaw && bathroomsRaw !== 'x' && BATHROOM_VALUES.includes(bathroomsRaw)
        ? bathroomsRaw
        : null,
    householdSize: Math.min(12, Math.max(1, Number(size) || 1)),
    income: income === 'x' ? null : Number(income) || null,
    circumstances:
      circs === 'x' ? {} : Object.fromEntries(circs.split('+').map((k) => [k, true])),
  };
}
