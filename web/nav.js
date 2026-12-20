// App navigation (phase 2 of the overhaul, zack 2026-12-20): the same five
// places from every page, as a bottom bar on phones and a left rail on wider
// screens, plus 211 always one tap away. Built with DOM calls only (no
// innerHTML): it sits on pages that hold a session in localStorage.
//
//   mountNav({ root: '../', current: 'home' })
//
// `root` is the path from the page to the site root ('./' on the screener).
// Signed out, the places that need an account (Talk to Toto, Profile) go to
// sign-up with ?next= so the person lands where they were heading.

import { currentUser } from './auth.js?v=__BUILD__';

const SVG = 'http://www.w3.org/2000/svg';
const ICONS = {
  home: ['M3 10.5 12 3l9 7.5', 'M5 9.5V21h14V9.5', 'M9.5 21v-6h5v6'],
  matches: ['M4 6h16', 'M4 12h16', 'M4 18h10'],
  toto: ['M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z'],
  plan: ['M9 6h11', 'M9 12h11', 'M9 18h11', 'M4 6l1 1 2-2', 'M4 12l1 1 2-2', 'M4 18l1 1 2-2'],
  profile: ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z', 'M4 21a8 8 0 0 1 16 0'],
  phone: ['M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2'],
};

function icon(name) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'appnav__icon');
  for (const d of ICONS[name]) {
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

export function navItems(root, signedIn) {
  const gated = (path) => (signedIn ? `${root}${path}` : `${root}signup/?next=${encodeURIComponent(`${root}${path}`)}`);
  return [
    { id: 'home', label: 'Home', href: `${root}hub/` },
    // Matches: the saved-profile view when signed in, the screener otherwise.
    { id: 'matches', label: 'Matches', href: signedIn ? `${root}dashboard/` : root },
    { id: 'toto', label: 'Talk to Toto', short: 'Toto', href: gated('assistant/') },
    { id: 'plan', label: 'My plan', href: `${root}hub/#plan` },
    { id: 'profile', label: 'Profile', href: gated('profile/') },
  ];
}

export function mountNav({ root = '../', current = null } = {}) {
  if (document.querySelector('.appnav')) return;
  const signedIn = Boolean(currentUser());
  const list = document.createElement('ul');
  list.className = 'appnav__list';
  for (const item of navItems(root, signedIn)) {
    const a = document.createElement('a');
    a.className = 'appnav__link';
    a.href = item.href;
    if (item.id === current) a.setAttribute('aria-current', 'page');
    const label = document.createElement('span');
    label.className = 'appnav__label';
    label.textContent = item.short || item.label;
    if (item.short) a.setAttribute('aria-label', item.label);
    a.append(icon(item.id), label);
    const li = document.createElement('li');
    li.append(a);
    list.append(li);
  }
  const help = document.createElement('a');
  help.className = 'appnav__help';
  help.href = 'tel:211';
  help.setAttribute('aria-label', 'Call 211 for local help, any time');
  const helpLabel = document.createElement('span');
  helpLabel.textContent = 'Call 211';
  help.append(icon('phone'), helpLabel);

  const nav = document.createElement('nav');
  nav.className = 'appnav';
  nav.setAttribute('aria-label', 'Toto');
  nav.append(list, help);
  document.body.append(nav);
  document.documentElement.classList.add('has-appnav');
}
