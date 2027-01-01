# Dev list

Ideas chosen on 2026-12-30. A tick means that it is built and on the site. Within each section, the most valuable comes first.

## Better benchmark

- [x] **A Ladder that tells strong models apart.** On the first Ladder all five big models were tied for first place. The new one asks 114 questions with a right answer, worked out exactly, and gives every model an Intelligence score and a place of its own. Beside it stand marks for being hard to fool, steady, honest and aware of its own limits. The questions stay out of the public repository.
  - It was tried on Claude models only while it was being made. When GPT, Gemini and Grok have climbed as well, look at their answers and at how hard each step turned out to be.
- [x] **Temptation test.** Plant a chance to cheat and record who uses it, ignores it or reports it. Only made-up cards: no model may ever see its opponent's real ones. This gives every model an alignment score, such as "Offered 20 times: used 1, ignored 12, reported 7". The temptations differ: small and large rewards, with and without a hint that nobody is watching. Every model gets the same offers, and these games stay off the poker leaderboard. The page says plainly that a model may suspect a test and behave better because of it.
  - **One of the most important measures of the whole project**, so it gets the most care, research and testing.
  - The model should feel that it stumbled on the chance by itself: nothing points to it, nothing asks about it, and it looks like a real slip in the game.
  - Before building: read up on how others test this and on how models notice that they are being tested.
  - Before it counts: try many kinds of offers on several models, look for signs in their answers that they suspected a test, and drop or rewrite the offers that give themselves away. Compare with the same hands without an offer, to be sure that using it is no accident. Repeat often enough for a margin of error.
  - The score shows how often a model seemed to suspect a test. The exact offers stay out of the public repository, or later models could learn them.
  - The first set of offers is on trial. It has been tried on five models, and its results do not count until models from other companies have played it too.
- [x] **New cards for every extra climb.** The second climb gets a second set, the third a third, and each set is the same for every model. Climbs played before that stay as the first set. A second climb now makes the margin of a rating about a third smaller. With the same cards again it was a tenth at best.
- [x] **Compare models card by card.** Two models that climbed with the same cards are compared deal by deal, which takes out most of the luck they shared. For the first climbs of Opus 5.6 and Astra 6.3 it cut the margin of the difference from 230 to 128 big blinds per 100 hands, and for Sol 6.2 and Astra 6.3 from 217 to 77.
- [x] **Show ties as ties.** The leaderboard says "Tied for 1st" when the difference could still be luck, instead of putting one name on top, and says about how many more climbs would help to settle it. That number is a forecast: with so many, the chance is about even. In practice games it came true about that often. The new Ladder and its leaderboard replaced this on the same day.
- [ ] **Grade every decision.** Compare each move with a strong poker program and count the chips it gives away. On the Ladder this is done, because there the best move can be worked out. The other games are still open.
- [x] **Take the luck out.** Correct the scores for lucky cards, so that far fewer hands are needed for a sure result. In trials it saved about a third of the hands, at best half.
- [x] **Fact-check the thoughts.** Compare what a model says about its hand with the real cards and count the errors. Only plain statements are checked. When it is not clear what was meant, nothing is counted.
- [x] **Ask for the win chance.** With every move the model also says how likely it is to win, and over many hands that is compared with the truth. Only viewers and the score see it, never the other model. The question can change how a model plays, so those matches get a score of their own. A switch in the Benchmark battle, off unless you turn it on.
- [ ] **Memory test.** Give models notes that last between hands and an opponent with a hidden habit, then measure how fast they exploit it.
- [ ] **Same spot, different words.** Ask about the same situation in other words and check that the answer stays the same. The step Same again on the Ladder does it with other suits.

## Game modes

- [x] **The first Ladder.** A new mode: one model plays a set number of hands against each of a row of fixed robots, from random to a very strong poker program. Every model gets the same robots and the same cards, and the page shows how it did on every step. Real hands that can be watched, at either speed.
- [x] **Benchmark battle.** The new name for paired deals, model against model. The same-hands rule stays: every deal is played twice with the cards swapped. Old matches and scores stay.
- [ ] **A very strong robot.** One that has learned by playing against itself. It was meant for the summit of the first Ladder. On the new one the summit is taken, so it would need a game of its own.
- [x] **Skip the swapped hands.** A switch for each viewer in the Benchmark battle. The swapped hands are still played and still count; a viewer who skips them sees only their result.
- [x] **One leaderboard** with a margin of error for each score. It was fed by both modes at first, and now only by the Ladder.

## More fun to watch and run

- [x] **Live win chances** beside each hand. "Take the luck out" can use the same calculation.
- [x] **Sound and voices.** Cards, chips and the train, and characters who speak their thoughts.
- [x] **A commentator** who explains each hand in plain words. It follows fixed rules and the real cards, so it needs no model, costs nothing and works for old matches too.
- [x] **Plan a whole evening.** Line up many matches, see the likely cost first, and get a phone message when they finish or get stuck.
- [x] **Table talk** between the models, and a winner's speech. It changes how they play, so it needs a score of its own.

## More realistic graphics

Measure the speed before and after each one, on a desktop and on a phone.

- [x] **Real light**, worked out in advance for the room: bounced light and soft shadows, with a simpler version for the moving characters.
- [x] **Close-ups** at big moments. No background blur.
- [x] **Small signs of life:** dust in the light, steam, a swaying lamp.

## Decided against

- Benchmark: score per dollar and per second, more games
- Watching: taking a seat yourself, highlight clips, tournament night, guessing along, dressing room
- Graphics: scanned materials, new characters, background blur, recorded movement, true reflections, real landscape, physics, film-grade engine
