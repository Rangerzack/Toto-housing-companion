---
name: visual-critique
description: A structured, evidence-based critique of rendered UI - goal clarity, hierarchy, typography, spacing, consistency, density, copy, states - that also flags generic AI aesthetics. Use to review screenshots, a running page, or a design before approval.
---

# Visual critique

Critique the **rendered** interface. Capture it first with the `design-qa`
script at 390, 768 and 1280 px (light and dark) if screenshots were not
provided. Read the user goal; do not read the designer's rationale.

## Pass 1 - five-second test (per screen)
Where am I? What matters most here? What do I do next? If any answer is
unclear, that is the top finding.

## Pass 2 - fundamentals
1. **Hierarchy:** one focal point; headings clearly stepped; primary action
   visually dominant and singular.
2. **Typography:** count distinct sizes/weights in use (more than ~6 sizes is
   drift); line length 45-75ch; consistent line height; numbers aligned.
3. **Spacing:** values on the scale; related items closer than unrelated
   (proximity); consistent section rhythm.
4. **Alignment and grid:** shared left edges; no near-misses of 1-4 px.
5. **Colour:** semantic use only; accent reserved for action/selection;
   status never colour-only.
6. **Consistency:** same component looks and behaves the same everywhere;
   matches the design system.
7. **Density and efficiency:** steps and clicks to the goal; scrolling past
   chrome; repeated information.
8. **Copy:** per `ux-writing`; duplicated or filler text.
9. **States:** empty, loading, error, long content, zero results.

## Pass 3 - generic AI aesthetic check
Flag each: cards wrapping everything; nested cards; radii > 12 px on
containers; decorative gradients, glows, blurred blobs, glassmorphism; emoji
or random icons as decoration; everything centred; giant hero for a tool;
same-weight everything; badges/pills overused; filler subtitles restating
titles; inconsistent spacing between equivalent blocks.

## Output
```
### Keep
- <what works and must survive>
### Must-fix
1. <finding> - evidence: <screenshot>#<element> - fix: <specific change>
### Should-fix
### Consider
```
Specific beats general: "Programme titles are 15 px/600 and benefit text is
15 px/400; make the title 17 px/700 so the eye lands there" - not "improve
hierarchy".
