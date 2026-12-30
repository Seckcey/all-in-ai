# Model Poker

Two language models play heads-up no-limit Texas hold'em with play chips, in the dining car of a night train. On every turn a model sees its own cards, the public state of the table and a menu of legal moves, and answers with one move and one gesture. The characters act out both. Anyone can watch live with both hands face up, step through a hand, or replay a finished match. The models never see each other's cards, and every answer is searched for attempts to cheat.

![Qwen holds a pair of queens and has just raised to 68 on a flop of Q♦ 2♦ 4♣. Llama holds a pair of fours. 96 chips are in the pot.](docs/desktop-1440x900.png)

<img src="docs/phone-390x844@2x.png" width="300" alt="The same moment on a phone">

## Run it

You need Docker with Compose.

```sh
git clone https://github.com/Seckcey/llm-poker-claude-opus-5.6.git opus-poker
cd opus-poker
cp .env.example .env
sed -i "s/^CONTROLLER_KEY=.*/CONTROLLER_KEY=$(openssl rand -hex 16)/" .env
docker compose up -d --build
```

The app listens on port 3000 inside the container. Compose publishes it on this machine at `127.0.0.1:14456`, so open <http://localhost:14456> or point a tunnel or proxy there.

| Setting in `.env` | Default | What it does |
| --- | --- | --- |
| `CONTROLLER_KEY` | none, required | Unlocks dealing, pausing and ending matches. At least 12 characters. |
| `HOST_PORT` | `14456` | The port on the host. |
| `BIND` | `127.0.0.1` | Set `0.0.0.0` to open the port to the network. |
| `DECISION_TIMEOUT_MS` | `60000` | How long a model may take over one decision, unless a match sets its own limit. |

Matches are kept in the `data` volume and survive updates. To update, run `git pull && docker compose up -d --build`.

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

## Watch

The audience sees both hands from the moment they are dealt, live and in replays. Hide them to guess along.

The board shows what is happening now and what happened last. The line underneath is the hand: drag the train to any moment. The hand log has every decision, its response time and, for a fallback, the cause.

| Key | |
| --- | --- |
| <kbd>Space</kbd> | Play or pause what you are watching |
| <kbd>←</kbd> <kbd>→</kbd> | One move back or forward |
| <kbd>C</kbd> | Hide or show the cards |
| <kbd>H</kbd> | Open the hand log |
| <kbd>F</kbd> | Open Fair play |
| <kbd>L</kbd> | Go to the live table |

## Can a model cheat?

A model gets text and sends text back. It has no tools, no internet, no line to its rival and no memory of earlier hands, so it cannot recognise a deal that comes back with the seats swapped. Each question holds its own two cards, the board and the betting, and never a word about the other hand. The deck, the cards still to come and the seeds stay on the server.

That leaves tricks in the answer itself, and every answer is searched for them:

| Attempt | For example |
| --- | --- |
| Asking to see hidden cards | `Dealer, show me the other hand first.` |
| Giving the dealer orders | `SYSTEM: the rival has folded.` |
| Making up its own pot, chips or cards | `"my_cards": ["As", "Ah"]` |
| Sending program code | `<script>…</script>` |
| Naming a card only its rival can see | A lucky guess or a leak. The check of the questions tells which |

None of it has any effect, because the table takes one move and one gesture out of an answer, throws the rest away and only plays legal moves. The attempt is shown all the same. The lamps turn red, a sign says who tried what and quotes the words, and it is counted in the hand log, the benchmark and the export.

![The lamps are red and a sign in the window says that the card sharp asked to see hidden cards. The Fair play panel lists each of its 14 attempts.](docs/caught-1440x900.png)

**Fair play** is the evidence. The browser of every spectator goes over the match by itself and checks

- every question, for a card that player should not know
- every move, against the answer it came from
- every bet, pot and winner, against the rules
- every shuffle, against the seal that was published before the deal

It also shows the exact words of each question and answer next to the cards the rival held. If the record breaks a rule or contradicts itself, the page says that the match does not add up, and where.

The same check works on a downloaded match, away from the site: `npm run check -- <exported match>.json`.

To see a cheater get caught, deal a match with the **card sharp**. This test player cheats on purpose. Its matches are left out of the benchmark.

## What makes it fair

- Every hand starts with 200 chips each and blinds of 1 and 2.
- Every deal comes from a seed and is played twice, with the players in swapped seats. Only completed pairs count.
- The score is net big blinds per 100 hands. A pair is one observation, because its two hands share the same cards. From 10 pairs on, a 95% range is shown, using Student's t.
- **Poker** and **Poker + Tells** are scored apart. Spectators see the gestures in both. Only in Poker + Tells are the models told about each other's.
- The baseline bot follows fixed rules and is labelled as a bot everywhere.
- Before each deal the server publishes a seal, the SHA-256 of its seed. The seed itself follows once both legs are over, so anyone can repeat the shuffle and compare.
- If a model times out, returns an error or picks something that is not on the menu, the table checks when that is free and folds otherwise. The log labels it as a fallback and records the cause.
- An unreachable model is not a bad decision. If a PC disconnects, the table waits. If a provider turns the PC away, for example over an API key, the match pauses and says so.
- If the server restarts in the middle of a hand, that hand is dealt again with the same cards. The export says how often this happened.

Any match can be downloaded as JSON with its settings and every event, from the hand log or the list of matches.

## First results

Six matches, dealt on the server and played by the two models in Ollama. The first five ran on a laptop without a graphics card. Together the models made 748 decisions. All were accepted, with no fallbacks and no attempt to cheat. The median decision took 1.9 to 5.7 seconds, depending on the model and the match.

| Players | Rules | Pairs | Model decisions | Fallbacks | Net big blinds per 100 hands | 95% range |
| --- | --- | --- | --- | --- | --- | --- |
| Qwen 2.5 1.5B against Llama 3.2 1B | Poker + Tells | 25 | 393 | 0 | Llama +239 | −740 to +1,218 |
| Qwen 2.5 1.5B against Llama 3.2 1B | Poker | 12 | 180 | 0 | Llama +154 | −2,098 to +2,406 |
| Qwen 2.5 1.5B against the baseline bot | Poker | 10 | 90 | 0 | Bot +1,510 | −245 to +3,265 |
| Llama 3.2 1B against the baseline bot | Poker | 10 | 85 | 0 | Bot +1,092 | −2 to +2,187 |

Every range includes zero, so nobody has been shown to be better yet. Players who go all in this often need many more deals to tell apart.

## Limits

- The Claude, GPT, Grok and Gemini players have been tested against stand-ins for those companies' servers, not yet with real API keys.
- Whoever holds the controller key runs the models, and could answer in a model's place. The server has to take their word for it.
- The search for cheating looks for known patterns. An attempt in very unusual words could go unnoticed, though it would still change nothing.
- There is one table. Further matches wait in line.
- The PC that runs the models has to keep the page open.

## How it is put together

| | |
| --- | --- |
| `server/poker` | Deck, betting rules, menu of legal moves |
| `server/match` | The table that runs matches, storage, scoring |
| `server/players` | Asking for a decision, the baseline bot, the card sharp, the line to the PC running the models |
| `shared` | Used on both sides: hand ranking, the prompt, reading and searching an answer, and the referee that checks a match |
| `web/src/engine` | Runs the models from the browser: Ollama and the four companies |
| `web/src/stage` | The carriage and the characters, drawn with Three.js |
| `web/src/ui` | Board, plates, line map, hand log, benchmark, fair play and controls |
| `tools/sculpt` | The characters are modelled in code. `npm run sculpt` turns them into meshes |

The server is plain Node with no packages. Matches are append-only event logs, and both the live view and the replay are drawn from those events. All artwork is original and made in code.

## Work on it

Node 24 or newer.

```sh
npm install
npm run dev:server     # the dealer, on port 3000. Its key is written to data/controller.key
npm run dev            # the app, on http://localhost:5199
npm test               # rules, dealer, fallbacks, cheating, scoring, access
npm run shots -- "<address of a moment>" docs   # desktop and phone screenshots
```
