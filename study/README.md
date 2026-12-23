# If five known projects had used our default rules

A look back at 750 public pull requests, collected on 23 December 2026. None of these projects uses Arrabon.

"Asked" means the default rules would have asked the author for a deposit. "Exempt" means they would not.

| Project | Asked | Asked: merged / closed unmerged / open | Exempt: merged / closed unmerged / open | Asked, no decision in 3 days | in 14 days |
|---|---|---|---|---|---|
| godotengine/godot | 46 of 150 (31%) | 17% / 48% / 35% | 57% / 4% / 39% | 54% | 41% |
| matplotlib/matplotlib | 45 of 150 (30%) | 33% / 47% / 20% | 81% / 3% / 16% | 51% | 38% |
| astral-sh/uv | 36 of 150 (24%) | 3% / 44% / 53% | 65% / 10% / 25% | 83% | 78% |
| python/cpython | 34 of 150 (23%) | 26% / 15% / 59% | 77% / 6% / 17% | 76% | 62% |
| ghostty-org/ghostty | 27 of 150 (18%) | 30% / 48% / 22% | 93% / 1% / 6% | 22% | 15% |
| **All five** | **188 of 750 (25%)** | **22% / 41% / 37%** | **75% / 5% / 20%** | **59%** | **47%** |

* **About one pull request in four** would have been asked for a deposit.
* **41 of those 188 were merged.** Good newcomers would have met the deposit too. That is its cost.
* **About half (89 of 188) had no merge or close after 14 days.** With a 14-day window and no other decision, those deposits could have been taken back.

**Closed unmerged is not spam.** It includes duplicates, withdrawn work, changes nobody wanted and work redone elsewhere; 14 of
the 77 were closed by their own author. **This study cannot show that a deposit would have deterred anyone.** It only shows who
would have been asked.

## What we changed because of this

We tried two rules on the same 188 pull requests, then built both into the bot. **They were chosen after seeing the data, so this
is a reason to try them, not proof that they work.**

| Group | Pull requests | Merged | Closed unmerged | Open | Project's own spam or AI-policy label |
|---|---|---|---|---|---|
| Asked by the old rules | 188 | 41 | 77 | 70 | 18 |
| Now spared: 3 or more pull requests merged in other projects with 100+ stars | 66 | 18 | 25 | 23 | 2 |
| Still asked | 122 (16% of 750) | 23 | 52 | 47 | 16 |
| Opened while an earlier one by the same person was still open | 26 | 3 | 14 | 9 | 7 |

* **Merged work elsewhere**: spares 18 of the 41 good newcomers and lets through 2 of the 18 that the projects labelled themselves.
  It separates merged from closed only a little; we tried six versions (1 or 3 pull requests; 100, 1,000 or 5,000 stars).
* **A deposit that doubles while earlier ones wait**: few people do this, and little of it was merged. One author had ten open
  at once in uv: 50 XLM at a flat 5 each, 555 XLM with doubling.

After this study we made the first rule stricter: the three merges must now be in three different projects, and merges by a bot don't
count. The table shows the rule as it was tested, so the current bot asks at least as many people as shown.

The last row counts any earlier pull request that was still open; stars are today's, not those of the day.

## Method

* **Projects**, named before looking at any results: Godot, Ghostty, uv and matplotlib have written rules restricting AI contributions
  ([1](https://contributing.godotengine.org/en/latest/development/contribution_rules.html#ai-assisted-contributions),
  [2](https://github.com/ghostty-org/ghostty/blob/main/AI_POLICY.md),
  [3](https://github.com/astral-sh/.github/blob/main/AI_POLICY.md),
  [4](https://matplotlib.org/devdocs/devel/contribute.html#use-of-generative-ai)); CPython is a busy project with many outside
  authors. curl was left out because it lands work by closing pull requests. All five are shown.
* **Sample**, fixed in advance: the 150 most recently opened in each project between 1 June and 21 November 2026. Everything
  was at least 31 days old. In busy projects 150 is only a few days: 4 for CPython, 8 for Godot.
* **Who is exempt**: today's owners, members and collaborators, the three default bots, and anyone with a pull request merged, or a commit
  on the main branch, *before* this one was opened. GitHub's own label shows today's status, so newcomers whose
  work was merged now look like regulars. Using it would have given 18%, not 25%.
* **Decision**: the first merge or close, by anyone, including the author or a bot.
* **Checked**: 19 picked and 20 random pull requests, through a different GitHub interface. All matched.

Run `node study/analyse.mjs` for every number, offline. `node study/elsewhere.mjs` repeats the merged-work search (2 minutes). `node study/collect.mjs` collects again (read only, about 12 minutes);
open items will have moved on. The data has no user names, but pull request numbers are public.

## Limits

* A merge or close is not a decision on a deposit. A maintainer must also accept or mark spam, so real refunds by silence could be higher.
* Current team members count as exempt even if they joined after the pull request. Commits under an unlinked email are missed.
  Pull requests GitHub has removed, for example from banned accounts, may be missing.
* Ghostty already closes pull requests from people nobody has vouched for, so its numbers show that rule at work. uv sometimes
  redoes outside work in its own pull requests, so "closed" there understates what was used.
* Five projects, 27 to 46 asked in each: read the percentages as rough. The total is not an average for GitHub.
* Added after seeing the results: some projects label such work themselves. Godot put its own `spam` label on 9 of
  the 46 asked and none of the 104 exempt; uv put `bot:ai-policy-close` on 9 of 36 and none of 114. These are their labels, not our judgement.
