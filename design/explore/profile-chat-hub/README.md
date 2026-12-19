# Profile-first, Toto as the hub: exploration (2026-12-19)

Design-process step 3 (exploration). Static prototypes only, not production
code, sample content (program names from the live data, phone numbers and
rentals are placeholders). Each page shows two states: `?state=setup` (first
visit, building the profile) and `?state=hub` (returning, profile complete).

- `a-toto-is-the-app.html` - A: one chat thread is the whole app; profile, plan
  and documents open from the header.
- `b-profile-home.html` - B: the profile is the home page; Toto is a bar docked
  at the bottom.
- `c-split-profile.html` - C (recommended): Toto's conversation with the
  profile building live beside it; on phones a Chat / Profile switch.

Preview: serve the repo root (`npx serve . -l 8777`) and open
`/design/explore/profile-chat-hub/<file>.html?state=hub`. They load the
shipped tokens and components from `web/styles.css`.
Awaiting zack's choice; no production code before it (design-process step 4).
