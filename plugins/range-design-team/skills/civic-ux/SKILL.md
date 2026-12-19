---
name: civic-ux
description: Design rules for public-service and social-service products (housing, benefits, eligibility screeners, applications) used by people under stress, on phones, with varied literacy and assistive tech. Use for any civic, nonprofit or government-adjacent interface or copy.
---

# Civic UX

Assume the user is tired, worried, on a cracked phone with a weak signal,
maybe reading in their second language, maybe with a caseworker beside them.
The cost of confusion is a missed benefit or a lost home.

## Principles (after GOV.UK and USWDS)
1. **Start with needs.** Answer "can I get help, how much, and what do I do
   next?" before anything else.
2. **Do the hard work to make it simple.** Ask fewer questions; never ask what
   you can infer; explain why you ask sensitive questions.
3. **One thing per page** for questions; progress shown; back always works and
   keeps answers.
4. **Never dead-end.** Every result, error or "not eligible" gives a next
   step: another programme, a phone number, a person.
5. **Honest uncertainty.** Say "you may qualify" and why; show what would
   change the answer. Never imply an official decision.
6. **Crisis first.** Emergency help (24/7 lines, shelter) is reachable from
   every results view without scrolling on mobile, and never gated on a
   checkbox.
7. **Privacy and consent.** Say what is stored and who sees it, in plain words,
   before asking. Anonymous use stays possible. Sensitive answers are
   optional.

## Content
- Reading age 9-12 (Flesch-Kincaid grade 6-8). Short sentences, common words,
  active voice, "you".
- Numbers people can act on: "$1,240 a month", "call (541) 555-0100", "about
  2-3 years on the waitlist".
- Spell out acronyms on first use; avoid agency jargon (AMI, HCV, LIHEAP) in
  headings - put the plain name first.

## Access
- WCAG 2.2 AA minimum; 16 px body text; 44 px touch targets; works at 320 px,
  400% zoom and with a screen reader; no time limits without warning.
- Works on slow 3G and old Android: small pages, no heavy fonts or video,
  content readable before scripts finish.
- Printable results (caseworkers print). Phone numbers are `tel:` links.

## Trust
- Name the organisation, show last-updated dates for programme data, cite the
  source, and give a human contact. Avoid marketing tone and urgency tricks.
