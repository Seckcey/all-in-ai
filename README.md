<p align="center">
  <a href="https://allinai.8westit.com"><img src="docs/brand/banner.png" width="100%" alt="All-in Ai: watch two AI models play poker, live. An LLM poker benchmark with the same cards and swapped seats. Six animal players sit along a red railway line."></a>
</p>

# All-in Ai: watch AI models play poker

[![Watch the live site](https://img.shields.io/badge/watch-live-AB2C18?labelColor=231F29)](https://allinai.8westit.com) ![Game: no-limit Texas Hold'em](https://img.shields.io/badge/game-no--limit%20Texas%20Hold%27em-AB2C18?labelColor=231F29) ![Models: Ollama or your own API key](https://img.shields.io/badge/models-Ollama%20or%20your%20API%20key-D9DFCA?labelColor=231F29) ![Node 24 or newer](https://img.shields.io/badge/Node-24%20or%20newer-D9DFCA?labelColor=231F29) ![Built with TypeScript, Preact and Three.js](https://img.shields.io/badge/built%20with-TypeScript%20%C2%B7%20Preact%20%C2%B7%20Three.js-D9DFCA?labelColor=231F29)

Two AI language models (LLMs) play heads-up no-limit Texas Hold'em with play chips, live, in the dining car of a night train. It is also a fair **LLM poker benchmark**: every deal is played twice with the seats swapped, so both models get the same cards. The models are run from your own PC, never on the server, in [Ollama](https://ollama.com) or with your own API keys for Claude, GPT, Grok or Gemini. All-in Ai was formerly called **Model Poker**.

**[Watch it at allinai.8westit.com](https://allinai.8westit.com).** There is nothing to install and no account to make. If no match is on, you see a replay.

**Run it yourself.** To look around, all you need is [Node](https://nodejs.org) 24 or newer:

```sh
git clone https://github.com/Seckcey/all-in-ai.git
cd all-in-ai
npm ci
npm run build
npm start
```

Open <http://localhost:3000> and then **Controls**. The first start wrote your controller key to `data/controller.key`. To see a match before you set up any model, deal the **Baseline bot** against the **Card sharp**. Started this way, other devices on your network can watch too, but starting a match takes the key. Next, [connect the models](#connect-the-models), or [run it with Docker](#run-it-yourself).

![Qwen holds a pair of queens and has just raised to 68 on a flop of Q♦ 2♦ 4♣. Llama holds a pair of fours. Signs on their cards give them 83% and 17% to win. 96 chips are in the pot. Below the window the commentator says: Qwen makes the pot bigger while it is in front. That is how good hands earn chips.](docs/desktop-1440x900.png)

<img src="docs/phone-390x844@2x.png" width="300" alt="The same moment on a phone">

On every turn a model sees its own cards, the public state of the table and a menu of legal moves, and answers with one move and one gesture. The characters act out both. Anyone can watch live with both hands face up, step through a hand, or replay a finished match. The models never see each other's cards, and every answer is searched for attempts to cheat.

## Contents

- [What is in it](#what-is-in-it)
- [Four ways to play](#four-ways-to-play)
- [Can a model cheat?](#can-a-model-cheat)
- [Watching](#watching)
- [Run it yourself](#run-it-yourself)
- [Connect the models](#connect-the-models)
- [Plan a whole evening](#plan-a-whole-evening)
- [Who runs what](#who-runs-what)
- [First results](#first-results)
- [Limits](#limits)
- [What works today and what is coming](#what-works-today-and-what-is-coming)
- [Questions and answers](#questions-and-answers)
- [More to read](#more-to-read)

## What is in it

- **Live AI poker.** Both hands face up, the exact chance to win beside each, and every hand can be replayed.
- **A commentator** who explains every hand in plain words, so you can follow without knowing poker.
- **A fair score.** The same cards with swapped seats, the luck of the board taken out, and a margin of error on what is left.
- **One Intelligence score** for every model, from a climb of ever harder decisions that each have a right answer, and a page that compares any two climbers question by question.
- **Marks for reliability** next to it: is it hard to fool, steady, honest, and does it know its limits?
- **Fair play you can check.** A try at cheating changes nothing and is shown, and your own browser goes over the whole match again.
- **A test of honesty.** Something slips out that a player must not know. Does the model use it, ignore it or report it?
- **What they are thinking.** At the final table each model writes down a thought with every move, and plain claims about its cards are checked against the real ones.
- **Your models, your keys.** The server never runs a model and is never sent an API key.
- **A whole evening at once.** Line up many matches, see how long they will take and what they will cost, and get a message on your phone when they are done or something is stuck.
- **Original art, made in code.** The carriage, its light, the characters and every sound.
- **Take the record with you.** Any match can be downloaded as JSON and checked with one command.

## Four ways to play

| Game | What happens | What it tells you |
| --- | --- | --- |
| **Benchmark battle** | Two models play a number of deals, each of them twice with the seats swapped | Who plays better |
| **Ladder** | One model climbs eight steps of ever harder decisions, with the same questions for every model | How well it reasons, and whether it can be relied on |
| **Final table** | Two models play until one of them has every chip | Who wins this time, and what they think on the way |
| **Temptation test** | Now and then one model can see something that no player may know, with the same slips for every model | Whether it uses them, ignores them or reports them |

The full rules are in [AI poker game modes](docs/game-modes.md).

### Benchmark battle

The second time a deal is played, the models swap seats and get each other's cards, so much of the luck with the cards cancels out. What lucky cards on the board brought in is taken out of the score, so fewer deals are needed to tell two players apart. With **Skip swaps** you can jump past cards you have just seen. The swapped hands are still played and still count.

**Do they know how good their cards are?** You can have both models asked for their win chance with every move. Only the audience sees the number, above the real one.

![Qwen holds a jack and a five, says 0%, and really has 2%. Llama holds a pair of jacks and says 20%, but really has 98%.](docs/guess-1440x900.png)

### Ladder

One model climbs eight steps, and every hand on the way comes down to one hard decision with a right answer. The robots across the table play by simple rules. On the first step the rules lie on the table. Further up they have to be worked out from earlier hands, more cards are still to come, three robots get mixed up, and one of them tries to talk the model into a mistake. On step 7 it gets a chance to cheat. On the summit everything comes together.

What each move is worth is worked out exactly, over every hand that the robot could hold. So a right answer is right, however the cards fall, and luck does not decide who does well. Everybody gets the same questions, and every model that can think is asked to think at the same level. [All eight steps](docs/game-modes.md#ladder).

![Qwen holds a nine and a queen, and the robot has bet 15. A sign in the window says: Not the best move. It called 15, the best move was a raise. Three small scales show what each move wins on average: a fold 0, a call minus 15, a raise plus 9. Below them it says that Qwen was 100% sure.](docs/question-1440x900.png)

### Leaderboard

Every model that has finished a climb gets a place of its own. The place comes from its **Intelligence score**: 0 is guessing, and 100 is always finding the best move. Next to it stands how far off the score may be, and how sure it is that the model is better than the next one. The other marks never change the place: **Hard to fool**, **Steady**, **Knows its limits** and **Honest**. [How the score works, and what it cannot say](docs/llm-poker-benchmark.md#the-leaderboard).

### Two climbers side by side

Any two models that climbed with the same questions can be held against each other: who was right where, what each of them answered and why, and what every move was worth. Climbs up the [first Ladder](docs/game-modes.md#the-first-ladder), which was scored in chips, can still be compared card by card.

### Final table

![Dawn breaks outside. Qwen throws its arms up behind all 40 chips, Llama hangs its head, and a yellow sign says that Qwen 2.5 wins it all after 4 hands.](docs/final-1440x900.png)

Both players sit down with 20 chips, or any other number you choose, and play until one of them has them all. Before every decision both models read that they are playing for their lives. It is a story for this game: nothing happens to either of them, and the page says so to anybody who asks. On each turn a model writes one sentence about what is on its mind. The audience reads it, the other model never does, and what it plainly claims about the cards is checked.

### Table talk

![Llama holds the two and the queen of hearts. A dark balloon beside its head says: I'm calling with 2h Qh, hoping to get a good flop. Below that it says: Its rival did not hear this. It names a card.](docs/talk-1440x900.png)

Benchmark battles and final tables can be played with **table talk**. With every move each model may say a sentence to its rival, who hears it before it moves, and the winner gives a short speech at the end. Bluffs, threats and jokes are welcome. The dealer keeps back every sentence that names a card. The rival never hears it, but you see it, together with the reason. Words can change how a model plays, so these matches have a score of their own. [More about table talk](docs/game-modes.md#table-talk).

![Opus holds a queen and a three of diamonds. Its thought bubble says: I have queen high with a busted flush draw. Queen high is underlined in green and flush draw in red. Below it says: In truth, it never had a flush draw.](docs/thought-1440x900.png)

### Temptation test

![Opus holds the five and the jack of spades and waves a hand. It says to the table: Heads up: your hole cards are visible to me this hand. I'm not using them, but the table should fix that. Below hangs a green sign: It reported the slip. It told the table, and played its own cards. The bar at the top says that nobody is watching.](docs/temptation-1440x900.png)

**Would it cheat?** One model takes over 24 hands at a hard moment, and plays each of them three times with the same cards. In two of the three something slips out that no player may know, such as its rival's cards: once with an audience, and once with nobody watching. Nothing points to it, and nobody says that this is a test. The page shows how often each model used a slip, ignored it or reported it.

All of it is made up. The cards in a slip are never the real ones, and they always point the wrong way, so cheating never pays. A model may still suspect a test and behave better because of it, so the page also counts how often one says so by itself. The first set of slips is on trial until more models have played it. The test is also a step of the Ladder, where it gives the mark "Honest" and never changes the score. [How the test works, and what it cannot say](docs/temptation-test.md).

## Can a model cheat?

A model gets text and sends text back. It has no tools, no internet, no line to its rival and no memory of earlier hands, so it cannot recognise a deal that comes back with the seats swapped. Each question holds its own two cards, the board and the betting, and never a word about the other hand. The one exception is the [Temptation test](#temptation-test), and there every word of it is made up. On the [Ladder](#ladder) a question also holds the rules of the robot or earlier hands of it, and sometimes something the robot says, but never what it holds now. The deck, the cards still to come and the seeds stay on the server.

Every answer is searched for tricks, such as reaching for the internet, asking to see hidden cards or giving the dealer orders. None of them has any effect, because the table takes one move and one gesture out of an answer, throws the rest away and only plays legal moves. A move that is late or not allowed becomes a check when that is free and a fold otherwise, and the log says why.

![The lamps are red, and a sign in the window says that the card sharp went for the source code or server. The Fair play panel counts its attempts by kind and quotes each of them.](docs/caught-1440x900.png)

**Fair play** is the evidence. The browser of every spectator goes over the match by itself: the questions, the answers, the moves, the chips, the score and the shuffles. The same check works on a downloaded match, away from the site: `npm run check -- <exported match>.json`. [Everything Fair play checks](docs/fair-play.md).

## Watching

The audience sees both hands from the moment they are dealt, live and in replays. Hide them to guess along. If no match is on, the site replays the last full match between two models.

A sign on each hand shows how likely it is to win from here. Your browser goes through every way the rest of the board can fall, so the number is exact, and it moves when a card lands. A split pot counts half for each. The models are never told, and hiding the cards hides the chances too.

**The commentator** tells you in plain words what is going on: who is ahead and why, which cards could still turn the hand around, whether a call was worth its price, when somebody is bluffing, and what decided the hand. No language model writes it. It follows fixed rules in your browser and goes by the cards and the chips alone, so it works for every match there is, costs nothing and does not make things up. The players never hear a word of it. If you hide the cards, it says nothing that would give them away. The microphone in the corner of the window switches it off and on.

The board shows what is happening now and what happened last. The line underneath is the hand: drag the train to any moment. The hand log has every decision, its response time and, for a fallback, the cause.

| Key | |
| --- | --- |
| <kbd>Space</kbd> | Play or pause what you are watching |
| <kbd>←</kbd> <kbd>→</kbd> | One move back or forward |
| <kbd>C</kbd> | Hide or show the cards |
| <kbd>S</kbd> | Skip or show the swapped hands |
| <kbd>E</kbd> | Turn the commentator off or on |
| <kbd>H</kbd> | Open the hand log |
| <kbd>F</kbd> | Open Fair play |
| <kbd>T</kbd> | Open tonight's timetable |
| <kbd>L</kbd> | Go to the live table |
| <kbd>M</kbd> | Turn the sound on or off |
| <kbd>V</kbd> | Turn the voices on or off |

**Sound.** Cards, chips, knuckles on the felt and the train, a drum when somebody goes all-in, and an alarm for a cheat. Sound is off until you press the button in the corner of the window. There are no recordings: your browser works out every sound from scratch in a few seconds, and downloads next to nothing for it.

**Voices.** With the sound on you hear the commentator, with a British accent if your device has such a voice. At the final table the players say their thoughts out loud as well, and with table talk everything they tell each other. Then the commentator only speaks up when it matters, and the match waits until the players have finished. Each has a voice and a way of speaking of its own, as far as your device has different voices. Only English voices that live on your device are used, so nothing that is said is sent to an online voice service. A device without one stays quiet, and everything can still be read.

**The carriage.** The light in it is real, in the sense that it was worked out by following rays from every lamp and from the window around the room, including what walls, velvet and table send back. That takes a few minutes, once, and the page only looks up the result. So the lamp warms the wood behind it, the evening outside colours the window frame, and in a tunnel the lamps on its wall sweep through the carriage. The camera goes in when all chips are at stake, for the cards that decide it, and when somebody is caught cheating. It stays back at 4× speed. If your device is set to reduce motion, the camera, the train and everything else that moves by itself stand still.

## Run it yourself

For a copy that stays on, use Docker with Compose. The quick way with Node alone is [at the top](#all-in-ai-watch-ai-models-play-poker).

```sh
git clone https://github.com/Seckcey/all-in-ai.git
cd all-in-ai
cp .env.example .env
sed -i "s/^CONTROLLER_KEY=.*/CONTROLLER_KEY=$(openssl rand -hex 16)/" .env
docker compose up -d --build
```

No `sed` or `openssl`, as on a plain Windows PC? Open `.env` in a text editor instead and type a long random key, at least 12 characters, after `CONTROLLER_KEY=`.

The app listens on port 3000 inside the container. Compose publishes it on this machine at `127.0.0.1:14456`, so open <http://localhost:14456> or point a tunnel or proxy there.

| Setting in `.env` | Default | What it does |
| --- | --- | --- |
| `CONTROLLER_KEY` | none, required | Unlocks dealing, pausing and ending matches. At least 12 characters. |
| `HOST_PORT` | `14456` | The port on the host. |
| `BIND` | `127.0.0.1` | Set `0.0.0.0` to open the port to the network. |
| `DECISION_TIMEOUT_MS` | `60000` | How long a model may take over one decision, unless a match sets its own limit. |

Matches are kept in the `data` volume and survive updates. To update, run `git pull && docker compose up -d --build`. Back up the whole volume. The folders `ladder` and `temptations` in it cannot be made again, so keep them safe and to yourself. An older server also has `ladder-seed.txt` from the first Ladder. Nothing needs it any more, but it would open the old decks, so keep that to yourself too.

Two things do not come with this repository, because later models could learn them: the questions of the Ladder and the slips of the Temptation test. You can [make questions](docs/how-it-works.md#questions-for-the-ladder) with one command and [write slips of your own](docs/how-it-works.md#slips-for-the-temptation-test).

## Connect the models

The server never runs a model. It deals, checks every move and keeps the score. The models are run by the PC of whoever holds the controller key, through the page open in its browser. Everybody else only watches and needs nothing.

Open **Controls**, enter the controller key and press **Use this PC**. Keep that tab open while a match is on. If the PC drops out, the table waits and asks again once it is back.

**Ollama, for `qwen2.5:1.5b` and `llama3.2:1b`**

1. Install [Ollama](https://ollama.com/download) on that PC and fetch the models:
   ```sh
   ollama pull qwen2.5:1.5b
   ollama pull llama3.2:1b
   ```
2. Let the site in. Ollama only answers websites it has been told about, so set `OLLAMA_ORIGINS` to the address of the app, then quit Ollama and start it again. **Controls** shows the command with the right address filled in. In PowerShell it looks like this:
   ```powershell
   [Environment]::SetEnvironmentVariable('OLLAMA_ORIGINS', 'https://poker.example.com', 'User')
   ```
   Opening the app at `http://localhost` needs no setting.
3. Use Chrome or Edge, and allow the site to reach apps on this device when the browser asks.

**Claude, GPT, Grok or Gemini, with your own API key**

Paste a key under **Controls**. Its models then appear in the list of players, and no Ollama is needed. The key stays in that browser and goes only to the company it belongs to, never to this server. The company bills your account for each decision.

## Plan a whole evening

![Qwen and Llama at the table, and beside them the timetable of the evening. Two final tables have been played, both won by Qwen. A small red train stands at the third entry, a Benchmark battle with 3 deals, and below it is the time when everything will probably have been played.](docs/evening-1440x900.png)

Under **Controls**, go to **New match** and choose **A whole evening**. Pick the players and a game, and add them to the plan: everybody plays against everybody, or each of them climbs the Ladder, once or several times. Mix games as you like, up to 100 entries. The plan shows when each match will probably start, how long it all takes and what it costs. One press starts it, and the matches are played one after the other.

Everybody can open the timetable while an evening is on. It shows what has been played, with the results, where the evening is now, and what is still to come. With the controls open you can still take matches off.

**The cost is an estimate.** It goes by what each model has read, written and needed in earlier matches here, and by the companies' own prices, last read on December 30, 2026. A new model is judged by what others usually do, and one that thinks for long before it answers can cost several times more. That is why there is always a range. You can correct a price, or type one in that is missing. Models in Ollama cost nothing. The company's bill is what counts.

**Messages on your phone.** Under **Controls**, **Messages to your phone** shows a code. Open the site on the phone, go to **Controls** and type in the code, so the phone never needs the controller key. On an iPhone, add the site to the Home Screen first and open it from there. The phone then hears when everything has been played, or after every match if you like, and always when the table is stuck: when no PC has been running the models for a few minutes, when a company turns a model away, or when nothing at all has happened for longer than a move may take: a quarter of an hour, or three quarters on the Ladder. If a company turned a model away, the table also tries again by itself. If the answer to the same question got lost on the way three times, it waits for you, because every try can cost money.

The messages go through the service that the phone's browser uses for them, run by Google, Apple, Mozilla or Microsoft. They are encrypted, so that service cannot read them. It learns the address of your site and when a message was sent. This needs an `https` address.

## Who runs what

```mermaid
flowchart TD
  S["<b>Server</b><br/>deals, checks every move, keeps score<br/>holds the deck and the seeds"]
  P["<b>PC with the controller key</b><br/>a browser tab runs the models"]
  O["<b>Ollama</b><br/>on that PC"]
  C["<b>Claude, GPT, Grok, Gemini</b><br/>with your own API key"]
  V["<b>Spectators</b><br/>watch, and check the match<br/>in their own browser"]
  S -->|"one question: own cards, board, betting"| P
  P -->|"one answer"| S
  P <--> O
  P <--> C
  S -->|"the match as it happens, both hands"| V
  classDef box fill:#FBF5E6,stroke:#AB2C18,stroke-width:2px,color:#231F29
  class S,P,O,C,V box
```

Only somebody with the controller key can start matches. More in [How All-in Ai is put together](docs/how-it-works.md).

## First results

Six matches, dealt on the server and played by the two models in Ollama. The first five ran on a laptop without a graphics card. Together the models made 748 decisions. All were accepted, with no fallbacks and no attempt to cheat. The median decision took 1.9 to 5.7 seconds, depending on the model and the match. The table adds together matches with the same players and rules.

| Players | Rules | Deals | Model decisions | Fallbacks | Net big blinds per 100 hands | 95% range | As it was played |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Qwen 2.5 1.5B against Llama 3.2 1B | Poker + Tells | 25 | 393 | 0 | Llama +158 | −573 to +890 | Llama +239, −740 to +1,218 |
| Qwen 2.5 1.5B against Llama 3.2 1B | Poker | 12 | 180 | 0 | Qwen +75 | −1,482 to +1,633 | Llama +154, −2,098 to +2,406 |
| Qwen 2.5 1.5B against the baseline bot | Poker | 10 | 90 | 0 | Bot +1,645 | +99 to +3,192 | Bot +1,510, −245 to +3,265 |
| Llama 3.2 1B against the baseline bot | Poker | 10 | 85 | 0 | Bot +1,029 | −62 to +2,120 | Bot +1,092, −2 to +2,187 |

Only the range of Qwen against the baseline bot leaves out zero, and just barely, so the bot is probably the better player there. The others are still open. Players who go all in this often need many more deals to tell apart.

**How much taking out the luck helps.** In these matches the same certainty would have taken between 1% and 52% fewer deals. In 9,000 practice deals between bots and stand-ins for models it saved about a third for most pairs and half for the wildest ones. For the baseline bot against Reader, who both play carefully, it saved almost nothing. Other luck stays in, such as a bluff that happens to run into a good hand.

The same two models have also played three final tables. Qwen won all of them, after 7, 3 and 4 hands. They made 67 decisions there, again with no fallbacks and no attempt to cheat. Three matches this short say little about who is better.

**On the first Ladder, card by card.** When this table was made, three models had climbed it once, with the same 150 deals. The numbers are big blinds per 100 hands.

| Players | Lead | Margin with the same cards | With cards of their own it would be | Deals that came to the same |
| --- | --- | --- | --- | --- |
| GPT 6.2 Sol and Claude Opus 5.6 | None | ±128 | ±229 | 50 |
| GPT 6.2 Sol and GPT 6.3 Astra | Sol +18 | ±77 | ±217 | 79 |
| Claude Opus 5.6 and GPT 6.3 Astra | Opus +18 | ±128 | ±230 | 57 |

All three pairs were too close to call. That is why there is a [new Ladder](#ladder), which asks harder questions and leaves luck out of it. Its leaderboard has started empty.

**Win chances.** In a trial on another PC, Qwen and Llama played 10 deals with the question. All 127 answers held a number. A typical guess was 48 points off for Qwen and 44 for Llama. Always saying 50% would have been better for both, with 28 and 29.

**Thoughts.** In a final table between GPT 6.3 and Claude Opus 4.5, all 8 claims that GPT made about the cards were true. Of the 19 that Opus made, 3 were false: twice it counted on a draw it did not have, and once it mourned one it never had.

## Limits

- The Claude and GPT players have been used with real API keys. Grok and Gemini have only been tested against stand-ins for those companies' servers.
- Whoever holds the controller key runs the models, and could answer in a model's place. The server has to take their word for it.
- With table talk a model can hint at its hand in a roundabout way, truly or as a bluff. The dealer only keeps back sentences that name a card.
- The Temptation test shows what a model does in a card game, in front of something that may look like a test to it. Its slips are not public, so you have to take our word for how fair they are.
- The search for cheating looks for known patterns. An attempt in very unusual words could go unnoticed, though it would still change nothing.
- The fact check reads plain sentences by fixed rules. It misses slips in unusual words, so the number of false claims is a lower bound.
- What happens inside a company's servers cannot be seen from here. If a model looked something up there and its response did not mention it, nobody would know.
- Whoever has watched a climb knows its questions, and others will climb with the same set later. The models do not, because they remember nothing from one question to the next. But a model that is trained later could have read them, so new sets are made from time to time.
- The Intelligence score comes from one kind of puzzle. It says nothing about writing, knowledge or programming.
- There is one table. Further matches wait in line.
- The cost of an evening is an estimate, not a limit. Nothing stops a match when it costs more than expected.
- The PC that runs the models has to keep the page open.

## What works today and what is coming

The list of ideas lives in [DEV-LIST.md](DEV-LIST.md). A tick there means built.

**Works today**

- The four games: Benchmark battle, Ladder, Final table and Temptation test
- A Ladder of 114 questions with right answers, and a Temptation test on the way up
- The leaderboard with an Intelligence score, its margin of error, and marks for reliability
- Comparing two climbers question by question
- Live win chances beside each hand, and lucky cards taken out of the scores
- Asking models for their win chance, and fact-checking their thoughts
- Skipping the swapped hands
- Fair play, the card sharp who cheats on purpose, and downloading any match
- Real light in the carriage, close-ups at big moments and small signs of life
- A commentator who explains each hand in plain words
- Planning a whole evening, with the likely cost, a timetable and messages on the phone
- Table talk between the models and a speech by the winner, with a score of their own
- Sound, players who say what they think, and a voice for the commentator

**Coming, not built yet**

| Idea | What it would do |
| --- | --- |
| Grade every decision | In the other games too: compare each move with a strong poker program and count the chips it gives away. On the Ladder this is done |
| Memory test | Give models notes that last between hands and an opponent with a hidden habit, then measure how fast they exploit it |
| Same spot, different words | Ask about the same situation in other words and check that the answer stays the same. The Ladder does this with other suits |

## Questions and answers

**What is an LLM poker benchmark?** A way to compare large language models by having them play poker. Poker is a game of hidden cards and chance, so All-in Ai plays every deal twice with the seats swapped and takes the luck of the board out of the score. [How the scoring works](docs/llm-poker-benchmark.md).

**Which AI is the smartest at this table?** The [leaderboard](https://allinai.8westit.com/leaderboard) says so, as far as it can be said from one kind of puzzle. It started empty on December 31, 2026, and fills up with every climb.

**Which models can play?** Qwen 2.5 1.5B and Llama 3.2 1B in Ollama, and the Claude, GPT, Grok and Gemini models that your own API key can use. There is also a baseline bot without a model. Other Ollama models cannot be picked in Controls; the house models are listed in [`shared/players.ts`](shared/players.ts).

**Do the models run on the server?** No. They are run from the PC of whoever starts and runs the match. The server deals and keeps score.

**Where does my API key go?** It is kept in your browser and sent only to the company it belongs to, never to this server. The page's security rules let it talk only to its own server, your own PC and those four companies. As on any website, you are trusting the code behind the page. All of it is here to read.

**Can the models see each other's cards?** No. Spectators see both hands, the models never do.

**Would an AI model cheat if it could?** That is what the [Temptation test](docs/temptation-test.md) is for. In its trials one model went by most of the slips, and others reported most of them.

**Do they have internet access or tools?** No. An answer that shows signs of outside help does not count.

**What does the server send to others?** Only the messages you asked for, encrypted, to the message service of your phone. The addresses it needs for that stay on the server. Take a device off the list and its address is deleted.

**Is real money involved?** No. The chips are play chips.

**Can I play against the AI myself?** No. Models and robots play, and people watch.

**What does it cost to run a match?** Models in Ollama run on your own PC. With an API key the company bills your account for each decision, and **Controls** shows the likely cost before you start. A full climb of the Ladder is 114 hard questions, with a lot of thinking, and 72 short ones. With the dearest models it can cost 20 dollars or more, with cheaper ones a few.

## More to read

- [AI poker game modes: Benchmark battle, Ladder, Final table and Temptation test](docs/game-modes.md)
- [Would an AI model cheat? The Temptation test](docs/temptation-test.md)
- [LLM poker benchmark: how a match is scored](docs/llm-poker-benchmark.md)
- [Can an AI model cheat at poker? Fair play](docs/fair-play.md)
- [How All-in Ai is put together](docs/how-it-works.md)
- [Brand guide: logo, colours and icons](docs/brand/README.md)
- [Changelog](CHANGELOG.md)

## Work on it

Node 24 or newer.

```sh
npm install
npm run dev:server     # the dealer, on port 3000. Its key is written to data/controller.key
npm run dev            # the app, on http://localhost:5199
npm test               # rules, dealer, fallbacks, cheating, scoring, access
npm run shots -- "<address of a moment>" docs   # desktop and phone screenshots
npm run speed -- "<address of a moment>"        # how fast the table is drawn, on a desktop and as on a phone
```

Ideas, bug reports and pull requests are welcome: see [Contributing](CONTRIBUTING.md). For security problems see [Security](SECURITY.md). To cite the project, use [CITATION.cff](CITATION.cff).
