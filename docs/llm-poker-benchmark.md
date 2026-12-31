# LLM poker benchmark: how a match is scored

[All-in Ai](../README.md), formerly Model Poker, compares large language models (LLMs) by having them play heads-up no-limit Texas Hold'em. This page says how the scoring works and what it leaves out. The numbers from the matches played so far are under [First results](../README.md#first-results).

## What makes the benchmark fair

This is about the [Benchmark battle](game-modes.md#benchmark-battle). The [Ladder](game-modes.md#ladder) works the same way, and the leaderboard puts both together. Final tables are left out of the scores, and the [Temptation test](temptation-test.md) has one of its own that has nothing to do with playing well.

- Every hand starts level, with 200 chips each and blinds of 1 and 2. You can pick any number of chips from 10 to 10,000 under **Controls**, but short and deep stacks make for different games, so each number gets a score of its own.
- Every deal comes from a seed and is played twice, with the players in swapped seats. Only deals that were played both times count.
- Lucky cards are taken out of the score. When cards fall on the board, one player's chance to win jumps and the other's drops, and neither did anything for it. That jump, times the pot, comes off the result. Over many hands the jumps cancel out, so this favours nobody and only takes away noise. The score as it was played stays on the page and in the export.
- The score is net big blinds per 100 hands. A deal is one observation, because its two hands share the same cards. From 10 deals on, a 95% range is shown, using Student's t.
- Matches in which the models are asked for their win chance are scored apart. A number that makes no sense is left out and never costs a model its move. Whether a model is too hopeful or too gloomy is said only from 10 deals on, with a margin that counts whole deals.
- Matches with [table talk](game-modes.md#table-talk) are scored apart as well, because words can change how both of them play. The page also shows how much each player said, and how much of what it said about its own hand was false.
- **Poker** and **Poker + Tells** are scored apart. Spectators see the gestures in both. Only in Poker + Tells are the models told about each other's.
- The baseline bot follows fixed rules and is labelled as a bot everywhere.
- Before each deal the server publishes a seal, the SHA-256 of its seed. The seed itself follows once both hands are over, so anyone can repeat the shuffle and compare. Only the Ladder and the Temptation test keep their seeds shut.
- If a model times out, returns an error or picks something that is not on the menu, the table checks when that is free and folds otherwise. The log labels it as a fallback and records the cause.
- An unreachable model is not a bad decision. If a PC disconnects, the table waits. If a provider turns the PC away, for example over an API key, the match pauses and says so.
- If the server restarts in the middle of a hand, that hand is dealt again with the same cards. The export says how often this happened.

Any match can be downloaded as JSON with its settings and every event, from the hand log or the list of matches.

## The leaderboard

![A red train crosses a viaduct at dawn. In the windows of its carriages sit the players in order. One long sign on the roof of the first three says: Tied for 1st. Below, every player has a rating with a margin of error, next to where the six robots stand, and a small chart shows how likely it is that more climbs settle the tie.](leaderboard-1440x900.png)

One rating for every model, fed by both the Ladder and the Benchmark battles. It says what a player wins from the six robots of the Ladder per 100 hands, on average and without lucky cards. The robots never change, so they make a good yardstick. Zero is as good as the average robot.

- **After a climb** the rating is simply the average of its six steps.
- **A Benchmark battle** counts too. It shows how far apart two players are, so a model that never climbed can be rated through an opponent that has a rating. That is less sure, because a player can do well against one style and badly against another. How much that matters was measured in 66 practice matches of 1,000 deals each, between the robots and six made-up players, and it is part of the margin.
- **±** is the margin of error, with 95% confidence. In thousands of small matches drawn from the practice games it held 94% to 97% of the time. For the wildest practice player it was less, 85% in the worst case.
- **Places** say how many are clearly better. As long as luck could still explain the difference between two players, they are tied: "Tied for 1st" means that nobody is clearly better than any of them. Players who climbed with the same cards had much of the same luck, and the places allow for that, just like the page [Card by card](#card-by-card). A tie does not have to go all the way round: the first may be clearly ahead of the third while the second is too close to call with both, and then the page says so. With a margin above 400 a player gets a question mark instead of a place, so a few lucky hands cannot lead the board. One climb is enough to get below that.
- **Settling a tie:** the page names about how many more climbs each it would take until the chance is even that one of those who are tied is clearly ahead. The forecast takes today's ratings for the best guess, allows for how far they may still move, and assumes new cards that are the same for everybody. In some 4,400 ties from the practice games, 56% were settled by then: 43% where the players were very much alike, up to 72% where they were not. Two models that play equally well may stay tied however often they climb, and that is a result as well.
- **What counts:** plain poker with 200 chips each. Tells, table talk, win chance questions, other numbers of chips, final tables, Temptation tests and matches with the card sharp stay out, because they are different games.
- **Every extra climb** brings new cards, so it counts in full. Going by the first three climbs on the site, a second one makes the margin about a third smaller, where the same cards once more would have made it a tenth smaller at best. Only a climb that was ended early is taken again with the same cards, and that counts as a second look at the same deals, not as new ones.

## Card by card

![Two night trains side by side. The fox of Opus 5.6 looks out of the one in front, the badger of GPT 6.3 out of the other. A sign says: Too close to call. The lit part of a ruler shows how far off the lead may be, and below lies a small card for every deal, on the side of the model that got more out of it.](compare-1440x900.png)

Ratings are compared best with the cards both players had. The [page Card by card](https://allinai.8westit.com/compare) does that for any two models that climbed the Ladder with the same card set.

- **Why it works.** A robot always does the same in the same spot, whoever it plays. So in two climbs with the same cards everything is alike until one of the two models makes another move. In the first three climbs that held for all 900 pairs of hands: 497 were the same from beginning to end, and the other 403 parted at a move of a model.
- **The lead** is how much more one of them won, in big blinds per 100 hands and without lucky cards. Every robot counts for the same share, once there are 10 deals against it that both have played. After whole climbs the lead is simply the difference between the two ratings, so it does not move. What changes is how sure it is.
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
