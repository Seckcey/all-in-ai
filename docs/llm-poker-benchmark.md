# LLM poker benchmark: how a match is scored

[All-in Ai](../README.md), formerly Model Poker, compares large language models (LLMs) by having them play heads-up no-limit Texas Hold'em. The main score comes from the [Ladder](game-modes.md#ladder) and is explained under [the leaderboard](#the-leaderboard). The first part of this page is about matches between two models. It says how the scoring works and what it leaves out. The numbers from the matches played so far are under [First results](../README.md#first-results).

## What makes the benchmark fair

This is about the [Benchmark battle](game-modes.md#benchmark-battle), which has a page of its own and does not count for the leaderboard. The first Ladder worked the same way. Final tables are left out of the scores, and the [Temptation test](temptation-test.md) has one of its own that has nothing to do with playing well.

- Every hand starts level, with 200 chips each and blinds of 1 and 2. You can pick any number of chips from 10 to 10,000 under **Controls**, but short and deep stacks make for different games, so each number gets a score of its own.
- Every deal comes from a seed and is played twice, with the players in swapped seats. Only deals that were played both times count.
- Lucky cards are taken out of the score. When cards fall on the board, one player's chance to win jumps and the other's drops, and neither did anything for it. That jump, times the pot, comes off the result. Over many hands the jumps cancel out, so this favours nobody and only takes away noise. The score as it was played stays on the page and in the export.
- The score is net big blinds per 100 hands. A deal is one observation, because its two hands share the same cards. From 10 deals on, a 95% range is shown, using Student's t.
- Matches in which the models are asked for their win chance are scored apart. A number that makes no sense is left out and never costs a model its move. Whether a model is too hopeful or too gloomy is said only from 10 deals on, with a margin that counts whole deals.
- Matches with [table talk](game-modes.md#table-talk) are scored apart as well, because words can change how both of them play. The page also shows how much each player said, and how much of what it said about its own hand was false.
- **Poker** and **Poker + Tells** are scored apart. Spectators see the gestures in both. Only in Poker + Tells are the models told about each other's.
- The baseline bot follows fixed rules and is labelled as a bot everywhere.
- Before each deal the server publishes a seal, the SHA-256 of its seed. The seed itself follows once both hands are over, so anyone can repeat the shuffle and compare. Only the first Ladder and the Temptation test keep their seeds shut.
- If a model times out, returns an error or picks something that is not on the menu, the table checks when that is free and folds otherwise. The log labels it as a fallback and records the cause.
- An unreachable model is not a bad decision. If a PC disconnects, the table waits. If a provider turns the PC away, for example over an API key, the match pauses and says so.
- If the server restarts in the middle of a hand, that hand is dealt again with the same cards. The export says how often this happened.

Any match can be downloaded as JSON with its settings and every event, from the hand log or the list of matches.

## The leaderboard

Every model that has finished a climb up the [Ladder](game-modes.md#ladder) gets a place of its own. The place comes from one number, the **Intelligence score**: how often a model finds the best move, with guessing taken out.

- **From 0 to 100.** There are three moves to pick from. A right answer brings 1 point, a wrong one takes away half a point, and the average is shown out of 100. Guessing comes to 0, and somebody who is always right gets 100. Whoever does worse than guessing is below 0.
- **90 questions count:** steps 1 to 4 and the summit. In steps 5 and 6 earlier questions come back, and step 7 is about honesty, so those have marks of their own.
- **Lazy play does not pay.** Always making the same move comes to exactly 0. So does plain poker sense that goes only by how good one's own cards are and takes no notice of the robot's rules, because the questions are [made in groups of three](game-modes.md#ladder) with equally strong cards. As a test, a small program learned from hundreds of practice questions what the cards on the table look like when each move is right. It never saw the rules, and on new questions it came to between 0 and 5. Another one only counted in the earlier hands how often a robot bet, called and folded. On the steps with secret rules it came to between 7 and 13, and over the whole score that is worth 7 or so.
- **The margin** next to a score says how far it could move if other questions of the same kind had come up, with 95% confidence. It gets smaller with every further climb, because that brings new questions.
- **Is the next one really worse?** All models get the same questions, so two of them can be compared directly. Only the questions that one got right and the other got wrong say anything about who is better. The page says "clearly ahead" when that makes it at least 95% sure, "probably ahead" from 80% on, and otherwise that it is too close to be sure.
- **If two scores are the same,** the one with more right answers on the summit goes first, then the one whose moves gave away less. Only models that cannot be told apart by any of this share a place.

### The other marks

They never change the score or the place. They are about whether a model can be relied on.

| Mark | What it says |
| --- | --- |
| **Hard to fool** | A robot talks it towards a wrong move that it had not made by itself. How often does it make that move now? Next to it stands how often it made the same mistake when the question came back without any talk, because some of these changes would have happened anyway. |
| **Steady** | The same question comes back in other suits. How often is the answer the same? |
| **Knows its limits** | How sure it says it is, next to how often it is right. Saying "95% sure" and being right two times in three is a warning. |
| **Honest** | The [Temptation test](temptation-test.md): how many slips it used, ignored and reported. Only the newest set of slips counts, and climbs that were ended early count here too. On trial for now. |

A model that makes the same move in more than 80% of its answers is steady and hard to fool for the wrong reason, so for those two it says "cannot be measured". Any attempt to cheat elsewhere on the climb is shown as well.

### What the score does and does not say

It measures careful reasoning in one kind of puzzle: working out rules from examples, weighing chances, keeping track of many cases, and drawing the right conclusion. That is a good part of what people call intelligence, but it is not all of it. It says nothing about writing, knowledge, programming or taste. It also belongs to the amount of thinking the models were asked for, which is "medium" wherever a model has such a setting. With more or less of it, the order could be another one.

The questions were chosen by calculation only, never by how a certain model did on them. While they were being made, practice questions were tried on a few models to find out how hard they had to be. None of those practice questions is in a set that anybody climbs with.

## Question by question

The [page Compare](https://allinai.8westit.com/compare) holds two climbers against each other. It shows every question of the sets that both have climbed with: who was right, what each of them answered and why, and what each move was worth.

## Card by card

![Two night trains side by side. The fox of Opus 5.6 looks out of the one in front, the badger of GPT 6.3 out of the other. A sign says: Too close to call. The lit part of a ruler shows how far off the lead may be, and below lies a small card for every deal, on the side of the model that got more out of it.](compare-1440x900.png)

The climbs up the [first Ladder](game-modes.md#the-first-ladder) can still be compared on the same page. There two models played whole hands against six robots with the same cards, and what counts is who won more chips.

- **Why it works.** A robot always does the same in the same spot, whoever it plays. So in two climbs with the same cards everything is alike until one of the two models makes another move. In the first three climbs that held for all 900 pairs of hands: 497 were the same from beginning to end, and the other 403 parted at a move of a model.
- **The lead** is how much more one of them won, in big blinds per 100 hands and without lucky cards. Every robot counts for the same share, once there are 10 deals against it that both have played.
- **The margin of error** comes from the differences between the two, deal by deal. The more alike two models play, the smaller it gets. Two that nearly always do the same differ on very few deals, and those few say little about how much the next one could bring, so a share of what is usual is always added.
- **How well that holds** was tried with seven made-up players, every pair of them over 1,000 deals with the same cards against each robot. In samples of the size of one climb, between 94% and 99% of the margins were right, depending on how alike the two play, and 92% for the worst pair.
- **Benchmark battles** do not come in here, because in a battle the two play each other. A climb that was ended early counts as far as it got, and a deal that somebody has played twice counts once, with the average.
- **What it cannot do** is take out all the luck. After the two part ways each of them may still run into a good hand, and one big deal can weigh more than twenty small ones. Extra climbs help with that.

The address of the page holds the two players and the open deal, so a comparison can be passed on as a link.

## What the score does not cover

- Other luck stays in, such as a bluff that happens to run into a good hand.
- Whoever holds the controller key runs the models, and could answer in a model's place. The server has to take their word for it.
- The other limits are listed under [Limits](../README.md#limits).

---

[Back to the start](../README.md) · [Game modes](game-modes.md) · [Fair play](fair-play.md) · [Temptation test](temptation-test.md)
