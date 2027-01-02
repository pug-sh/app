---
paths:
  - "src/pages/routegen/ideas/**"
---

# Ideas

The page is for people who aren't analysts: what to try next stands large, and everything else tested for the same result beside it, as names. Pug tries by itself what people do here, once a week, and somebody can write down what they think brings people back or leads to a goal. Both are tested on the people who were here already. An idea can only be renamed or deleted afterwards, or one could bend it until it holds up. Somebody who tries to get more people to do one of them says so, and the page then answers by itself whether more do it, and whether it helps.

- **Everything an analyst looks for stands behind "How does Pug know?"**: shares in per cent, months, systems, and what the numbers can't tell. In front of it are only names, and counts such as 33 of 100.
- **"Not worth pushing" is only about the one result that was picked.** What goes the other way, what most do anyway and what a goal needs never stand there without saying so (`piles.ts`), or somebody would take the cart out of a shop.
- **A thing has one name everywhere**: what somebody called the idea, or the goal's name where it is one, or words for a standard event (`in-words.ts`), or what stands on the button or in the address. It is a label and never part of a sentence, since other languages would have to bend it.
- **The form says how many did something, and never how many of them reached the result.** Whoever saw that would try one event after another until a pair looks good, and a pair found that way is mostly chance.
- **No shares while an idea needs more people.** Whatever lies between them could be chance.
- **No word of statistics**: no significance, confidence or sample. A test reads every sentence of every verdict.
- **A verdict with a difference always says what it can't tell**, behind "How does Pug know?". Others like them are a comparison, not an experiment.
- An idea's shares have the same number of decimals, its months included, or 0.62% beside 0.44% would read 1% and 0%. The rarest one decides, so `allSharesOf` lists only shares that the page shows. The two crowds are of the same size for the same reason (`pairOf`).
- What keeps all ideas from an answer (pug is new, no cookies, too few so far) is said once (`no-answer.tsx`): large, or beside the people who stand there until then. More people don't help with the first two, so nothing there says that more are needed.
- **Coming back is a choice only where pug can recognize people** (`recognized.ts`): not on a website where fewer than 300 visitors of the last 30 days, and fewer than 1 in 10, would be known again. An app, a project with ideas about it and a count that fails keep the choice. Where pug has searched, what it counted then decides instead, except in a project's first weeks. Without a goal either, the page asks for one (`ask-for-goal.tsx`).
- **A test takes up to a minute and goes on while the page is left**, so a run is kept in an atom by the idea's id, and its answer goes to the project it was started in. A failed one leaves the idea's last numbers. Pug tries again that night only where its nightly job runs, so the page says "tonight" only there.
- An unset number reads as 0. Shares are read by presence (`isFieldSet`), and a `needed_count` of 0 means that nobody can say yet.
- A verdict this build doesn't know arrives as `UNSPECIFIED`. It stands under "Can't say yet", and shows its numbers without a label.
- **What pug found and what somebody wrote down look the same** and share the lists. What stands large goes by what it says, not by who had it. A find isn't the project's, so nobody can rename, delete or test it (`isFound` in `aims.ts`). Only behind "How does Pug know?" it says that pug tried it, and among how many: one of many can look good by chance.
- **Pug searches for coming back and for the goals, and for nothing else**, once a week. Only there the page says "By tomorrow", and numbers say how old they are only after nine days.
- **"At most" and "by" are the server's promise** (`needed_arrival_count`, `expected_time`): the first answer comes by then, and it can be that nothing is worth trying. So a search's day is never "around", and never the day on which pug knows what brings people back.
- **While nothing is worth trying, "When Pug can say more" stays beside whatever stands large**, or the lists below it would move once somebody opens a name. So nothing that it says is said large too (`isToldBeside`).
- **A search leaves out a test's months and systems.** They come with `Get`, asked for as soon as something stands large (`use-whole.ts`). Only one of the same test counts, or its months would stand beside other numbers.
- **The server names goals by their ids, and a goal keeps its id when its event is replaced.** So a find counts as needed for a goal only where the search of that goal's present event is there too (`isNeeded` in `piles.ts`).
- **Only pug's nightly job gives a try its answer, and only people end one.** So there is no button to begin one where that job hasn't run lately or the server can't note a try (`canTry`), and no "Test again" beside one that runs.
- **What was stopped before pug could say goes back to where it was.** Only what has a result moves to "Tried before" (`tries.ts`), or one wrong press would take the best thing out of "Worth trying" for good.
- **A try ends the one that runs for the same result, a colleague's too.** So a press names the one that the page shows (`replacedTryId`), and the server begins nothing where another one runs (`IDEA_TRY_RUNNING`). It takes a second press, since weeks of counting go with it.
- **Only the list says what runs after a press.** The answer to a press is about one idea, and older than what a colleague did meanwhile. So nothing is taken from it: the button stays busy until the last list asked for is there (`tries.atoms.ts`).
- **The words never contradict the numbers beside them.** Pug compares people on the same system and from the same source, so more of them can do it although the plain numbers aren't higher. Then the numbers stay away (`countsOf`). "3 of 100" needs 100 people, or it is made up.
- **A try's shares are of those who came since it began, an idea's of everybody over all months.** Both stand behind "How does Pug know?", the try's first, and the idea's say whose they are (`sentences.tsx`). So an idea can still hold up after "This didn't help", and "Set as goal" stays away there all the same.
