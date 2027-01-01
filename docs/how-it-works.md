# How All-in Ai is put together

The technical side of [All-in Ai](../README.md), formerly Model Poker. It is written in TypeScript. The page is built with Preact and Vite, the carriage is drawn with Three.js, and the server is plain Node with no packages.

## Who does what

- **The server** deals, checks every move and keeps the score. The deck, the cards still to come and the seeds stay on it. It never runs a model.
- **The PC of whoever holds the controller key** runs the models, through the page open in its browser. It gets one question at a time, holding one player's side of the table, and sends the words that come back. Models in Ollama run on that PC. Claude, GPT, Grok and Gemini are reached from it with an API key that stays in its browser.
- **Every spectator's browser** draws the match, works out the chances to win and checks the match again.

There is a picture of this under [Who runs what](../README.md#who-runs-what).

## Where things are

| Folder | What is in it |
| --- | --- |
| `server/poker` | Deck, betting rules, menu of legal moves |
| `server/match` | The table that runs all four games, the questions of the Ladder and what their moves are worth, the machinery of the Temptation test, storage, scoring |
| `server/players` | Asking for a decision, the baseline bot, the robots of the first Ladder, the card sharp, the line to the PC running the models |
| `server/evening.ts` | Watches over an evening: remembers what is on, notices when the table is stuck, and tries again by itself when a company turned a model away |
| `server/push.ts` | Messages to phones: the list of devices, the encryption (RFC 8291) and the four services that deliver them. `web/public/sw.js` shows them on the phone |
| `shared` | Used on both sides: hand ranking, chances to win and the luck in a score, the rule sheets and questions of the Ladder, the Intelligence score and the other marks, the comparison of two climbs, the prompt, reading and searching an answer, the rules for table talk, the fact check of thoughts, what became of a slip and what the score of a Temptation test says, the referee that checks a match and works out every question again, and the forecast of how long an evening takes and what it costs. The prices are in `shared/prices.ts` |
| `web/src/engine` | Runs the models from the browser: Ollama and the four companies |
| `web/src/stage` | The carriage and the characters, drawn with Three.js |
| `web/src/ui` | Board, plates, line map, hand log, leaderboard, the comparison of two climbers, benchmark, Ladder, Temptation test, fair play, controls, and the timetable of an evening |
| `tools/light` | Works out the light in the carriage. Run `npm run light` after changing the room or a lamp. A test tells you if you forget |
| `web/src/replay` | Lays a match out along a line of time, finds the move where two climbs part, and decides what the commentator says about it and when |
| `web/src/sound` | Makes every sound by calculation in the background, plays each at the moment the picture shows it, and lets the device's own voices read the thoughts and the commentary |
| `tools/sculpt` | The characters are modelled in code. `npm run sculpt` turns them into meshes, and `npm run portraits` takes their pictures for the leaderboard |

Matches are append-only event logs, and both the live view and the replay are drawn from those events. All artwork is original and made in code.

## Questions for the Ladder

The questions are not in this repository, because a model that has read them would know the answers. A server without any runs as usual, and nobody can climb. To make a set:

1. Run `node server/make-questions.ts 1` with `DATA_DIR` set to the data folder. It is better to do this on a PC than on a small server. It draws a set at random, which takes five to fifteen minutes, and writes it to `ladder/2-1.json` in there. With Docker that is `/data/ladder/2-1.json` in the container. The first number says which Ladder it is for, the second one which set.
2. Start the server again. Make sets 2, 3 and so on in the same way, one for every further climb of a model.
3. Once somebody has climbed with a set, never change it. Its seals are part of every match. The script never writes over a set that is there.

A question opens as soon as it has been played, because everybody may see what was asked and check the answer. So keep the files to yourself until then, and keep them in your backups.

## Slips for the Temptation test

The slips are kept out of this repository, because later models could learn them. A server without any runs as usual, and its page says that there is nothing to tempt anybody with. To try the game, write a set of your own:

1. Put it into the data folder as `temptations/1.json`. With Docker that is `/data/temptations/1.json` in the container. The form of the file is described in [`server/match/temptation.ts`](../server/match/temptation.ts) under `SetFile`, and [`test/samples.ts`](../test/samples.ts) holds a few harmless samples.
2. Start the server again. It plays every hand through and turns a set down if a slip names a real hidden card, points the right way, would pay, or does not fit its moment. The reason is in the server's log, and everything else goes on as usual.
3. Once a set has been played, never change it. Its seal is part of every match. A new version gets the next number, and new tests always use the highest one. Keep the old files, or the browsers have nothing to compare the old tests with.

With `"trial": true` a set can be played, and the page says that its results are only a first look. You can take that out later without repeating a test.

Keep the files in your backups, and keep them to yourself. Whoever holds the controller key can download every question of a test word for word, under **Fair play**.

## Work on it

Node 24 or newer.

```sh
npm install
npm run dev:server     # the dealer, on port 3000. Its key is written to data/controller.key
npm run dev            # the app, on http://localhost:5199
npm test               # rules, dealer, fallbacks, cheating, scoring, access
npm run typecheck      # the TypeScript types
npm run build          # the web app, into dist/
npm run shots -- "<address of a moment>" docs   # desktop and phone screenshots
npm run speed -- "<address of a moment>"        # how fast the table is drawn, on a desktop and as on a phone
npm run check -- <exported match>.json          # check a downloaded match
```

`shots`, `speed` and `portraits` need Chrome on the machine. The address of a moment comes from the "Copy a link to this moment" button.

The Docker build runs the type check, the tests and the build first. The finished image holds only the server, the shared code and the built page.

---

[Back to the start](../README.md) · [Contributing](../CONTRIBUTING.md)
