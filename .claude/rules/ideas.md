---
paths:
  - "src/pages/routegen/ideas/**"
---

# Ideas

Somebody writes down why they think people come back or reach a goal, and pug tests it on the people who were here already. An idea can only be renamed or deleted afterwards, or one could bend it until it holds up.

- **The form says how many did something, and never how many of them reached the result.** Whoever saw that would try one event after another until a pair looks good, and a pair found that way is mostly chance.
- **No shares while an idea needs more people.** Whatever lies between them could be chance.
- **No word of statistics**: no significance, confidence or sample. A test reads every sentence of every verdict.
- **A verdict with a difference always says what it can't tell.** Others like them are a comparison, not an experiment.
- Shares in one section have the same number of decimals, their months included, or 0.62% beside 0.44% would read 1% and 0%. The rarest one decides, so `allSharesOf` lists only shares that the page shows.
- What keeps all ideas from an answer (pug is new, no cookies, too few so far) is said once above them (`top-notes.tsx`), not in each row. More people don't help with the first two, so such a row doesn't say "Needs more people".
- **A test takes up to a minute and goes on while the page is left**, so a run is kept in an atom by the idea's id, and its answer goes to the project it was started in. A failed one leaves the idea's last numbers. Pug tries again that night only where its nightly job runs, so the page says "tonight" only there.
- An unset number reads as 0. Shares are read by presence (`isFieldSet`), and a `needed_count` of 0 means that nobody can say yet.
- A verdict this build doesn't know arrives as `UNSPECIFIED`, and shows its numbers without a label.
