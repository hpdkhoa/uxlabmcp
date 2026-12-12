# UX rule set for the dashboard and its results

Plan 5061060a, steps s1 and s2. Written 2026-12-12. Approved by the owner 2026-12-12: "Approve" (review 45bb6987).

The owner's words (2026-12-11): "create a plan to create the UI UX agent or rule or something to improve my dashboard UI
UX first and later is the UI UX of every result produced by this dashboard."
Picks: "Sourced research + your rules" (dec:702); "Readability walls" (dec:705); font wall "Your style + floor".

## Walls (never scored, never traded; a step that breaks one is undone)

| Id | Rule | Measure | Source |
|---|---|---|---|
| W1 | Text contrast at least 4.5:1; large text (24 px, or 18.66 px bold) at least 3:1 | computed text colour over the real background behind it, WCAG ratio | WCAG 2.2 SC 1.4.3, AA, read from w3.org/TR/WCAG22 on 2026-12-12 |
| W2 | No cut or overflowing text: no "...", no line clamp hiding text, nothing past the screen | element with ellipsis, clamp or hidden overflow whose content is larger than its box; element right edge past the screen; the picked text of a select wider than its box; two texts whose shown glyph boxes cross (more than 4 px sideways and a third of the line height) | the owner 2026-12-08 (word wrap, "every textbox"); ATTENTION.md B8; WCAG 2.2 SC 1.4.10 |
| W3 | Font size: body at least 30 px desktop and 17 px phone; no text below 13 px anywhere | computed font size of every text element and of body | the owner, round 2 "Your style + floor"; responsive-web-style skill (2026-11-03) |
| W4 | The page fits 390 px: no sideways page scroll on an iPhone 13 Pro (390 x 844) | page scroll width at 390 px | the owner 2026-11-10 and 2026-12-08 (iPhone 13 Pro); WCAG 2.2 SC 1.4.10 (320 CSS px) |

## Scored (measured and ranked, not walls)

| Id | Rule | Measure | Source |
|---|---|---|---|
| S1 | Tap targets at least 24 x 24 px; aim 44 x 44 | smaller side of each button, link, input | WCAG 2.2 SC 2.5.8 AA (24) and 2.5.5 AAA (44); Apple HIG 44 pt not confirmed (page did not load in the fetch) |
| S2 | Control borders and focus rings at least 3:1 against their neighbours | border colour vs background | WCAG 2.2 SC 1.4.11, AA |
| S3 | Line height at least 1.5 for body text | computed line height / font size | WCAG 2.2 SC 1.4.12, AA |
| S4 | Keyboard focus always visible | focus outline present on every control | WCAG 2.2 SC 2.4.7, AA (from a summary, not read verbatim) |
| S5 | Hover pop-ups can be dismissed and stay while hovered | pop-up behaviour per control | WCAG 2.2 SC 1.4.13, AA |
| S6 | Report board attention rules B1 to B10 | per ATTENTION.md checks | K:\Projects\Claude\cc\dashboard\ATTENTION.md (rule:24 to 33) |
| S7 | Every section folds, count on its header | sections with no fold or no count | the owner 2026-11-20 (global rule) |
| S8 | Charts show points, legend and stats with their meaning | chart parts present | the owner 2026-11-08 (global rule) |
| S9 | Phone text boxes fit one screen with room to drag around them | box height vs visible screen | the owner 2026-12-08 |
| S10 | On a phone a file link or preview opens without reloading the page | page reload count on tap | the owner 2026-11-17 |
| S11 | Rarely used features sit on a second screen (progressive disclosure) | use count per feature (phase 3) | NN/g, Progressive disclosure: "defers advanced or rarely used features to a secondary screen" |
| S12 | The first words of a line carry its meaning | line openers | NN/g F-shaped pattern; ATTENTION.md B3 |

## Not applied without the owner's word

- House style (Tahoma, line 1.8, #1a1a1a / #f8f8f8): the style skill says an existing page keeps its look until the owner asks. The dashboard is an existing page.

## Gathered in s1 (owner UI rules found, all kept above)

- 2026-11-01 markdown in every text box, every section folds (dec:237)
- 2026-11-08 charts rule; 2026-11-10 table columns, iPhone 13 as the phone norm
- 2026-11-12 phone step names hidden (fixed d62e175); steps all folded, long replies clamp with Show more (dec:261)
- 2026-11-14 settings tab, rem sizes (one root size scales the page)
- 2026-11-17 phone link reload; 2026-11-20 every section folds; 2026-11-19 board rules B1 to B10
- 2026-12-08 word wrap in every box, phone text box size, iPhone 13 Pro default
- Conflict found and settled: dec:261 asks a 4-line clamp with Show more on long replies; W2 forbids hidden text. The owner, 2026-12-12: "Allowed with Show more". A clamp counts as a cut only when no Show more sits beside it.
- 2026-12-12, the owner (188a1960): "Add both as walls": text drawn over other text and the text inside a select box are W2 fails.
- 2026-12-12, the owner (6877e6a9): "Both walls": a word broken inside itself where it would fit whole (word-split), and text drawn past the box that holds it (text-spill), are W2 fails. A path or id wider than its section may break.
- 2026-12-12, the owner (c81a2562): "Web Vitals count": the transition jump measure (s8b, scored) leaves out the shift in the 0.5 s after a click.
