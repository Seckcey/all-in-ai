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

![A red train crosses a viaduct at dawn. In the windows of its carriages sit the players in order, with their places on the roof, or a question mark while it is too early for one. Below, every player has a rating with a margin of error, next to where the six robots stand.](leaderboard-1440x900.png)

One rating for every model, fed by both the Ladder and the Benchmark battles. It says what a player wins from the six robots of the Ladder per 100 hands, on average and without lucky cards. The robots never change, so they make a good yardstick. Zero is as good as the average robot.

- **After a climb** the rating is simply the average of its six steps.
- **A Benchmark battle** counts too. It shows how far apart two players are, so a model that never climbed can be rated through an opponent that has a rating. That is less sure, because a player can do well against one style and badly against another. How much that matters was measured in 66 practice matches of 1,000 deals each, between the robots and six made-up players, and it is part of the margin.
- **±** is the margin of error, with 95% confidence. In thousands of small matches drawn from the practice games it held 94% to 97% of the time. For the wildest practice player it was less, 85% in the worst case.
- **Places** are only as sure as they can be. "1–2" means that luck could still explain the order. With a margin above 400 a player gets a question mark instead of a place, so a few lucky hands cannot lead the board. One climb is enough to get below that.
- **What counts:** plain poker with 200 chips each. Tells, table talk, win chance questions, other numbers of chips, final tables, Temptation tests and matches with the card sharp stay out, because they are different games.
- **Every extra climb** brings new cards, so it counts in full. Going by the first three climbs on the site, a second one makes the margin about a third smaller, where the same cards once more would have made it a tenth smaller at best. Only a climb that was ended early is taken again with the same cards, and that counts as a second look at the same deals, not as new ones.

## What the score does not cover

- Other luck stays in, such as a bluff that happens to run into a good hand.
- Whoever holds the controller key runs the models, and could answer in a model's place. The server has to take their word for it.
- The other limits are listed under [Limits](../README.md#limits).

---

[Back to the start](../README.md) · [Game modes](game-modes.md) · [Fair play](fair-play.md) · [Temptation test](temptation-test.md)
