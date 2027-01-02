---
paths:
  - "src/pages/routegen/ideas/**"
---

# Ideas

The page is for people who aren't analysts: what to try next stands large, and everything else tested for the same result beside it, as names. Somebody writes down what they think brings people back or leads to a goal, and pug tests it on the people who were here already. An idea can only be renamed or deleted afterwards, or one could bend it until it holds up.

- **Everything an analyst looks for stands behind "How does Pug know?"**: shares in per cent, months, systems, and what the numbers can't tell. In front of it are only names, and counts such as 33 of 100.
- **"Not worth pushing" is only about the one result that was picked.** What goes the other way, what most do anyway and what a goal needs never stand there without saying so (`piles.ts`), or somebody would take the cart out of a shop.
- **A thing has one name everywhere**: what somebody called the idea, or the goal's name where it is one, or words for a standard event (`in-words.ts`), or what stands on the button or in the address. It is a label and never part of a sentence, since other languages would have to bend it.
- **The form says how many did something, and never how many of them reached the result.** Whoever saw that would try one event after another until a pair looks good, and a pair found that way is mostly chance.
- **No shares while an idea needs more people.** Whatever lies between them could be chance.
- **No word of statistics**: no significance, confidence or sample. A test reads every sentence of every verdict.
- **A verdict with a difference always says what it can't tell**, behind "How does Pug know?". Others like them are a comparison, not an experiment.
- An idea's shares have the same number of decimals, its months included, or 0.62% beside 0.44% would read 1% and 0%. The rarest one decides, so `allSharesOf` lists only shares that the page shows. The two crowds are of the same size for the same reason (`pairOf`).
- What keeps all ideas from an answer (pug is new, no cookies, too few so far) is said once (`no-answer.tsx`): large, or beside the people who stand there until then. More people don't help with the first two, so nothing there says that more are needed.
- **Coming back is a choice only where pug can recognize people** (`recognized.ts`): not on a website where fewer than 300 visitors of the last 30 days, and fewer than 1 in 10, would be known again. An app, a project with ideas about it and a count that fails keep the choice. Without a goal either, the page asks for one (`ask-for-goal.tsx`).
- **A test takes up to a minute and goes on while the page is left**, so a run is kept in an atom by the idea's id, and its answer goes to the project it was started in. A failed one leaves the idea's last numbers. Pug tries again that night only where its nightly job runs, so the page says "tonight" only there.
- An unset number reads as 0. Shares are read by presence (`isFieldSet`), and a `needed_count` of 0 means that nobody can say yet.
- A verdict this build doesn't know arrives as `UNSPECIFIED`. It stands under "Can't say yet", and shows its numbers without a label.
