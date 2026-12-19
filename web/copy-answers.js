// The copy panel: for programs whose application lives on the agency's own
// website (program_delivery.route = 'link'). Toto cannot fill another site's
// form, so it lays the person's saved answers beside the "Apply online"
// button, each with its own Copy button. The person pastes and submits on the
// agency's site themselves; nothing here ever sends anything.
//
// copyGroups() is pure (tested in tests/copy_answers.test.js); copyPanel()
// builds DOM with textContent only, never innerHTML, because the values are
// the person's own data.
import { ANSWER_FIELDS } from './form-answers.js?v=__BUILD__';

const money = (n) => `$${Math.round(Number(n)).toLocaleString('en-US')}`;
const has = (v) => v !== null && v !== undefined && String(v).trim() !== '';
const yesNo = (v) => (v === true ? 'Yes' : v === false ? 'No' : null);

/**
 * The person's answers grouped the way application forms ask for them.
 * Only answers that exist are listed; an empty group is dropped. Nothing
 * sensitive is ever here: no SSN, birth date, account number or signature,
 * because Toto never stores them.
 *
 * @param {object|null} profile  a profiles row (or answersToProfile() output)
 * @param {string|null} email    the signed-in account's email
 * @returns {{title: string, rows: {key: string, label: string, value: string}[]}[]}
 */
export function copyGroups(profile, email = null) {
  const p = profile || {};
  const fa = p.form_answers && typeof p.form_answers === 'object' ? p.form_answers : {};
  const answer = (key) => (has(fa[key]) ? String(fa[key]).trim() : null);
  const row = (key, label, value) => (has(value) ? { key, label, value: String(value).trim() } : null);

  const name = [p.first_name, answer('middle_initial'), p.last_name].filter(has).join(' ');
  const homeState = p.state || null;
  const cityLine = answer('home_city') ? [answer('home_city'), homeState].filter(has).join(', ') : null;
  const landlordCity = answer('landlord_city') && [answer('landlord_city'), answer('landlord_state')].filter(has).join(', ');
  const mailingCity = [answer('mailing_city'), answer('mailing_state')].filter(has).join(', ');
  const income = has(p.annual_income) ? Number(p.annual_income) : null;
  const county = Array.isArray(p.preferred_counties) && p.preferred_counties.length ? p.preferred_counties[0] : null;

  const groups = [
    {
      title: 'About you',
      rows: [
        row('first_name', 'First name', p.first_name),
        row('last_name', 'Last name', p.last_name),
        name.includes(' ') ? row('full_name', 'Full name', name) : null,
        row('phone', 'Phone', p.phone),
        row('email', 'Email', email),
        row('language', ANSWER_FIELDS.primary_language.label, answer('primary_language')),
      ],
    },
    {
      title: 'Address',
      rows: [
        row('home_street', 'Street', [answer('home_street'), answer('home_apt')].filter(has).join(', ')),
        row('home_city', 'City, state', cityLine),
        row('home_zip', 'ZIP', answer('home_zip')),
        row('county', 'County', county),
        row('mailing_street', 'Mailing street', [answer('mailing_street'), answer('mailing_apt')].filter(has).join(', ')),
        row('mailing_city', 'Mailing city, state', answer('mailing_street') ? mailingCity : null),
        row('mailing_zip', 'Mailing ZIP', answer('mailing_street') ? answer('mailing_zip') : null),
        row('time_here', 'Time at this address', timeAt(answer('housing_years'), answer('housing_months'))),
      ],
    },
    {
      title: 'Household and money',
      rows: [
        row('household_size', 'People in household', p.household_size),
        row('adults', 'Adults', p.adults_count),
        row('children', 'Children', p.children_count),
        row('income_year', 'Yearly income', income !== null ? money(income) : null),
        row('income_month', 'Monthly income', income !== null ? money(income / 12) : null),
        row('rent', 'Monthly rent', has(p.current_rent) ? money(p.current_rent) : null),
        row('veteran', 'Veteran in household', yesNo(p.is_veteran)),
      ],
    },
    {
      title: 'Landlord',
      rows: [
        row('landlord_name', 'Landlord name', answer('landlord_name')),
        row('landlord_phone', 'Landlord phone', answer('landlord_phone')),
        row('landlord_street', 'Landlord address', [answer('landlord_street'), answer('landlord_apt')].filter(has).join(', ')),
        row('landlord_city', 'Landlord city, state', landlordCity),
        row('landlord_zip', 'Landlord ZIP', answer('landlord_zip')),
      ],
    },
    {
      title: 'Utilities',
      rows: [
        row('heat_vendor', ANSWER_FIELDS.heat_vendor.label, answer('heat_vendor')),
        row('electric_vendor', ANSWER_FIELDS.electric_vendor.label, answer('electric_vendor')),
      ],
    },
  ];
  return groups
    .map((g) => ({ title: g.title, rows: g.rows.filter(Boolean) }))
    .filter((g) => g.rows.length);
}

function timeAt(years, months) {
  const y = Number(years) || 0;
  const m = Number(months) || 0;
  if (!y && !m) return null;
  return [y ? `${y} year${y === 1 ? '' : 's'}` : null, m ? `${m} month${m === 1 ? '' : 's'}` : null]
    .filter(Boolean)
    .join(', ');
}

/** "Dec 18" style date for the applied note. */
export function appliedLabel(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Applied ✓';
  return `Applied ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ✓`;
}

/** Everything as plain text, one "Label: value" per line, for Copy all. */
export function copyAllText(groups) {
  return groups
    .map((g) => [g.title, ...g.rows.map((r) => `${r.label}: ${r.value}`)].join('\n'))
    .join('\n\n');
}

async function writeClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Older browsers and some in-app webviews: fall back to a hidden textarea.
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}

function node(tag, props = {}, children = []) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2).toLowerCase(), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of [].concat(children)) if (c) n.append(c);
  return n;
}

/**
 * The "Apply online" steps plus the answers panel, for a dialog.
 *
 * @param {{linkUrl: string, profile: object|null, email?: string|null,
 *          profileHref?: string, signedIn?: boolean, appliedAt?: string|null,
 *          onApplied?: (on: boolean) => Promise<string|null|boolean>,
 *          signInHref?: string, hasAccount?: boolean}} opts
 *   signedIn means the answers come from the saved profile; hasAccount (defaults
 *   to signedIn) means the person is signed in at all, so a signed-in person
 *   answering a fresh screener is never told to sign in.
 *   onApplied(true) records "I applied" and resolves to the timestamp (null on
 *   failure); onApplied(false) removes it. Without it, step 4 invites sign-in.
 * @returns {HTMLElement}
 */
export function copyPanel({
  linkUrl, profile, email = null, profileHref = 'profile/', signedIn = false,
  appliedAt = null, onApplied = null, signInHref = 'login/', hasAccount = signedIn,
}) {
  const groups = copyGroups(profile, email);
  const buttons = [];
  const reset = () =>
    buttons.forEach((b) => {
      b.textContent = 'Copy';
      b.classList.remove('copybtn--done');
    });
  const markDone = (b, label = 'Copied ✓') => {
    b.textContent = label;
    b.classList.add('copybtn--done');
  };

  const allBtn = node('button', {
    type: 'button',
    class: 'btn btn--solid btn--sm copyall',
    text: 'Copy all',
    onclick: async () => {
      if (await writeClipboard(copyAllText(groups))) {
        buttons.forEach((b) => markDone(b));
        allBtn.textContent = 'Copied all ✓';
      }
    },
  });

  const list = groups.map((g) =>
    node('div', { class: 'copygroup' }, [
      node('h5', { class: 'copygroup__title', text: g.title }),
      ...g.rows.map((r) => {
        const btn = node('button', {
          type: 'button',
          class: 'copybtn',
          'aria-label': `Copy ${r.label}`,
          text: 'Copy',
          onclick: async () => {
            if (await writeClipboard(r.value)) {
              reset();
              allBtn.textContent = 'Copy all';
              markDone(btn);
            }
          },
        });
        buttons.push(btn);
        return node('div', { class: 'copyrow' }, [
          node('div', { class: 'copyrow__text' }, [
            node('span', { class: 'copyrow__label', text: r.label }),
            node('span', { class: 'copyrow__value', text: r.value }),
          ]),
          btn,
        ]);
      }),
    ]),
  );

  return node('section', { class: 'copypanel', 'aria-label': 'Apply online' }, [
    node('ol', { class: 'copysteps' }, [
      node('li', {}, [
        node('strong', { text: 'Open the application on their website.' }),
        node('a', {
          class: 'btn btn--primary copypanel__apply',
          href: linkUrl,
          target: '_blank',
          rel: 'noopener noreferrer',
          text: 'Apply online ↗',
        }),
        node('span', { class: 'copypanel__hint', text: 'Opens in a new tab. Keep this one open too.' }),
      ]),
      node('li', { text: 'Copy your answers across: tap Copy, then paste into the matching box on their form.' }),
      node('li', { text: 'You press Submit on their site. Toto never sends anything for you.' }),
      appliedStep({ appliedAt, onApplied, signInHref }),
    ]),
    node('div', { class: 'copybox' }, [
      node('div', { class: 'copybox__head' }, [
        node('div', {}, [
          node('h4', { class: 'copybox__title', text: 'Your answers, ready to copy' }),
          node('p', {
            class: 'copybox__sub',
            text: signedIn
              ? 'From your Toto profile.'
              : hasAccount
                ? 'From the answers you gave here.'
                : 'From the answers you gave here. Sign in to save more, like your address.',
          }),
        ]),
        groups.length ? allBtn : null,
      ]),
      ...(groups.length ? list : [node('p', { class: 'copybox__sub', text: 'Nothing saved yet to copy.' })]),
      node('p', {
        class: 'copybox__safe',
        text: 'Type these yourself: Social Security number, date of birth, bank or account numbers and your signature. Toto never saves them.',
      }),
      signedIn ? node('a', { class: 'copybox__edit', href: profileHref, text: 'Something wrong? Edit it on your profile' }) : null,
    ]),
  ]);
}

/** Step 4: "I applied", so it shows on the dashboard. */
function appliedStep({ appliedAt, onApplied, signInHref }) {
  if (!onApplied) {
    return node('li', {}, [
      node('span', { text: 'Done? ' }),
      node('a', { href: signInHref, text: 'Sign in' }),
      node('span', { text: ' to keep track of what you applied to.' }),
    ]);
  }
  const status = node('span', { class: 'applied__status', role: 'status' });
  const button = node('button', { type: 'button', class: 'btn btn--ghost btn--sm applied__btn' });
  const undo = node('button', { type: 'button', class: 'linkbtn applied__undo', text: 'Undo' });
  const show = (at) => {
    button.hidden = Boolean(at);
    undo.hidden = !at;
    status.textContent = at ? appliedLabel(at) : '';
    status.classList.toggle('applied__status--on', Boolean(at));
  };
  button.textContent = 'I applied';
  button.addEventListener('click', async () => {
    button.disabled = true;
    const at = await onApplied(true).catch(() => null);
    button.disabled = false;
    if (at) show(at);
    else status.textContent = 'Couldn’t save that. Please try again.';
  });
  undo.addEventListener('click', async () => {
    undo.disabled = true;
    const ok = await onApplied(false).catch(() => false);
    undo.disabled = false;
    if (ok) show(null);
  });
  show(appliedAt);
  return node('li', {}, [
    node('span', { class: 'applied__text', text: 'Come back and mark it done, so it shows on your dashboard.' }),
    node('span', { class: 'applied__row' }, [button, status, undo]),
  ]);
}
