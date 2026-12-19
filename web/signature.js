// The "ROI and E-signature release": shown on the profile and, when it is
// missing, inside Ask Toto before a form is signed. The person signs it once
// (drawn or typed); after that each form is signed with one click.
//
// No innerHTML: every piece of text goes in through el() / textContent.
import { authedFetch, getAccessToken } from './auth.js?v=__BUILD__';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js?v=__BUILD__';
import { el } from './account-ui.js?v=__BUILD__';
import { RELEASE_TEXT, RELEASE_TITLE, RELEASE_VERSION } from './release-text.js?v=__BUILD__';

export { RELEASE_TITLE };

/** Today as the person's device shows it, MM/DD/YYYY. */
export function localDate(d = new Date()) {
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}/${d.getFullYear()}`;
}

export async function intake(step, body = {}) {
  const token = await getAccessToken();
  if (!token) throw new Error('Please sign in again.');
  const res = await fetch(`${SUPABASE_URL}/functions/v1/toto-intake/${step}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data;
}

/** The person's release, or null. `active` mirrors the server's check. */
export async function loadRelease() {
  const res = await authedFetch('signature_releases?select=printed_name,method,signed_at,revoked_at,release_version');
  if (!res.ok) return null;
  const row = (await res.json())[0];
  if (!row) return null;
  const ageDays = (Date.now() - new Date(row.signed_at).getTime()) / 86400000;
  return { ...row, active: !row.revoked_at && row.release_version === RELEASE_VERSION && ageDays < 365 };
}

// A canvas the person signs with mouse, finger or pen.
function signaturePad() {
  const canvas = el('canvas', { class: 'sigpad__canvas', width: 600, height: 160, 'aria-label': 'Draw your signature here' });
  const ctx = canvas.getContext('2d');
  ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#14205a';
  let drawing = false, empty = true;
  const at = (e) => {
    const r = canvas.getBoundingClientRect();
    return [(e.clientX - r.left) * (canvas.width / r.width), (e.clientY - r.top) * (canvas.height / r.height)];
  };
  canvas.addEventListener('pointerdown', (e) => { drawing = true; empty = false; canvas.setPointerCapture(e.pointerId); ctx.beginPath(); ctx.moveTo(...at(e)); });
  canvas.addEventListener('pointermove', (e) => { if (drawing) { ctx.lineTo(...at(e)); ctx.stroke(); } });
  const stop = () => { drawing = false; };
  canvas.addEventListener('pointerup', stop);
  canvas.addEventListener('pointercancel', stop);
  return {
    canvas,
    clear: () => { ctx.clearRect(0, 0, canvas.width, canvas.height); empty = true; },
    isEmpty: () => empty,
    png: () => canvas.toDataURL('image/png'),
  };
}

/**
 * Renders the release with its signing controls into `host`.
 * onSigned() runs after the server has recorded it.
 */
export function renderReleaseForm(host, { defaultName = '', onSigned } = {}) {
  const pad = signaturePad();
  const name = el('input', { type: 'text', class: 'input', id: 'release-name', autocomplete: 'name', value: defaultName, maxlength: '100' });
  const typed = el('input', { type: 'text', class: 'input sigpad__typed', 'aria-label': 'Type your name as your signature', maxlength: '100' });
  const agree = el('input', { type: 'checkbox', id: 'release-agree' });
  const status = el('p', { class: 'form-message', role: 'status' });
  let method = 'drawn';

  const drawWrap = el('div', { class: 'sigpad' }, [
    pad.canvas,
    el('button', { type: 'button', class: 'btn btn--ghost btn--sm', text: 'Clear', onclick: () => pad.clear() }),
  ]);
  const typeWrap = el('div', { class: 'sigpad field', hidden: true }, [typed]);
  const tabDraw = el('button', { type: 'button', class: 'sigtab sigtab--on', text: 'Draw', 'aria-pressed': 'true' });
  const tabType = el('button', { type: 'button', class: 'sigtab', text: 'Type', 'aria-pressed': 'false' });
  const setMethod = (m) => {
    method = m;
    drawWrap.hidden = m !== 'drawn'; typeWrap.hidden = m !== 'typed';
    tabDraw.classList.toggle('sigtab--on', m === 'drawn'); tabType.classList.toggle('sigtab--on', m === 'typed');
    tabDraw.setAttribute('aria-pressed', String(m === 'drawn')); tabType.setAttribute('aria-pressed', String(m === 'typed'));
  };
  tabDraw.addEventListener('click', () => setMethod('drawn'));
  tabType.addEventListener('click', () => { setMethod('typed'); if (!typed.value) typed.value = name.value; });

  const submit = el('button', { type: 'button', class: 'btn btn--primary', text: 'Sign the release' });
  submit.addEventListener('click', async () => {
    if (!agree.checked) { status.textContent = 'Tick the box to agree first.'; return; }
    if (name.value.trim().length < 2) { status.textContent = 'Enter your full name.'; return; }
    if (method === 'drawn' && pad.isEmpty()) { status.textContent = 'Draw your signature in the box.'; return; }
    if (method === 'typed' && typed.value.trim().length < 2) { status.textContent = 'Type your name as your signature.'; return; }
    submit.disabled = true; status.textContent = 'Saving…';
    try {
      await intake('release', {
        agree: true, printed_name: name.value.trim(), local_date: localDate(), method,
        signature_png: method === 'drawn' ? pad.png() : undefined,
        typed_text: method === 'typed' ? typed.value.trim() : undefined,
      });
      status.textContent = 'Signed and saved to your profile.';
      onSigned?.();
    } catch (e) { submit.disabled = false; status.textContent = e.message; }
  });

  host.replaceChildren(el('div', { class: 'release' }, [
    el('h3', { class: 'release__title', text: RELEASE_TITLE }),
    ...RELEASE_TEXT.map((t) => el('p', { text: t })),
    el('div', { class: 'field' }, [el('label', { class: 'release__field', for: 'release-name' }, ['Your full name']), name]),
    el('p', { class: 'release__label', text: 'Your signature' }),
    el('div', { class: 'sigtabs' }, [tabDraw, tabType]),
    drawWrap, typeWrap,
    el('label', { class: 'release__agree', for: 'release-agree' }, [agree, ' I have read this release and agree to sign electronically.']),
    submit, status,
  ]));
}

/** Profile section: status, download, withdraw — or the form to sign it. */
export async function renderReleaseSection(host, { defaultName = '' } = {}) {
  const release = await loadRelease();
  const body = el('div', {});
  if (release?.active) {
    const status = el('p', { class: 'form-message', role: 'status' });
    const download = el('button', { type: 'button', class: 'btn btn--ghost', text: 'Download signed copy' });
    download.addEventListener('click', async () => {
      try { location.assign((await intake('release-download')).url); } catch (e) { status.textContent = e.message; }
    });
    const withdraw = el('button', { type: 'button', class: 'btn btn--ghost', text: 'Withdraw' });
    withdraw.addEventListener('click', async () => {
      if (!confirm('Withdraw your release? Toto will stop signing and sharing documents for you until you sign it again.')) return;
      try { await intake('release-revoke'); await renderReleaseSection(host, { defaultName }); } catch (e) { status.textContent = e.message; }
    });
    body.append(
      el('p', { text: `Signed by ${release.printed_name} on ${new Date(release.signed_at).toLocaleDateString()}.` }),
      el('div', { class: 'release__actions' }, [download, withdraw]), status,
    );
  } else {
    if (release?.revoked_at) body.append(el('p', { text: 'You withdrew your release. Sign it again to let Toto sign forms for you.' }));
    else if (release) body.append(el('p', { text: 'Your release has expired or changed. Please sign the current version.' }));
    const formHost = el('div', {});
    body.append(formHost);
    renderReleaseForm(formHost, { defaultName, onSigned: () => renderReleaseSection(host, { defaultName }) });
  }
  host.replaceChildren(el('section', { class: 'psection release-section', 'aria-labelledby': 'release-heading' }, [
    el('h2', { id: 'release-heading', class: 'psection__title', text: RELEASE_TITLE }),
    el('p', { class: 'psection__blurb', text: 'Sign once so Toto can put your signature on the application forms you approve. You can withdraw it at any time.' }),
    body,
  ]));
}
