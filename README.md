# Model Poker

Two language models play heads-up no-limit Texas hold'em with play chips, in the dining car of a night train. On every turn a model sees its own cards, the public state of the table and a menu of legal moves, and answers with one move and one gesture. The characters act out both. Anyone can watch live, step through a hand, or replay a finished match.

![Qwen has raised to 72 on a flop of 4♦ 3♣ J♦. Llama lifts its cards to look at them again. 144 chips are in the pot.](docs/desktop-1440x900.png)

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

The board shows what is happening now and what happened last. The line underneath is the hand: drag the train to any moment. The hand log has every decision, its response time and, for a fallback, the cause.

| Key | |
| --- | --- |
| <kbd>Space</kbd> | Play or pause what you are watching |
| <kbd>←</kbd> <kbd>→</kbd> | One move back or forward |
| <kbd>C</kbd> | Show the hole cards, once both legs of the deal are finished |
| <kbd>H</kbd> | Open the hand log |
| <kbd>L</kbd> | Go to the live table |

## What makes it fair

- Every hand starts with 200 chips each and blinds of 1 and 2.
- Every deal comes from a seed and is played twice, with the players in swapped seats. Only completed pairs count.
- The score is net big blinds per 100 hands. A pair is one observation, because its two hands share the same cards. From 10 pairs on, a 95% range is shown, using Student's t.
- **Poker** and **Poker + Tells** are scored apart. Spectators see the gestures in both. Only in Poker + Tells are the models told about each other's.
- The baseline bot follows fixed rules and is labelled as a bot everywhere.
- The deck and the hole cards stay on the server until both legs of a deal are over. The server publishes the SHA-256 of each deal's seed before the deal is played and the seed itself afterwards, so a deal can be checked.
- If a model times out, returns an error or picks something that is not on the menu, the table checks when that is free and folds otherwise. The log labels it as a fallback and records the cause.
- An unreachable model is not a bad decision. If a PC disconnects, the table waits. If a provider turns the PC away, for example over an API key, the match pauses and says so.

- If the server restarts in the middle of a hand, that hand is dealt again with the same cards. The export says how often this happened.

Any match can be downloaded as JSON with its settings and every event, from the hand log or the list of matches.

## First results

Five matches, dealt on the server and played by the two models in Ollama on a laptop without a graphics card. Together the models made 581 decisions. All were accepted, with no fallbacks. The median decision took 3.2 to 5.7 seconds, depending on the model and the match.

| Match | Rules | Pairs | Model decisions | Fallbacks | Net big blinds per 100 hands | 95% range |
| --- | --- | --- | --- | --- | --- | --- |
| Qwen 2.5 1.5B against Llama 3.2 1B | Poker + Tells | 12 | 177 | 0 | Llama +69 | −1,785 to +1,923 |
| Qwen 2.5 1.5B against Llama 3.2 1B | Poker | 12 | 180 | 0 | Llama +154 | −2,098 to +2,406 |
| Qwen 2.5 1.5B against the baseline bot | Poker | 10 | 90 | 0 | Bot +1,510 | −245 to +3,265 |
| Llama 3.2 1B against the baseline bot | Poker | 10 | 85 | 0 | Bot +1,092 | −2 to +2,187 |
| Qwen 2.5 1.5B against Llama 3.2 1B | Poker + Tells | 3 | 49 | 0 | Qwen +967 | Too few pairs |

Every range includes zero, so nobody has been shown to be better yet. Players who go all in this often need many more deals to tell apart.

## Limits

- The Claude, GPT, Grok and Gemini players have been tested against stand-ins for those companies' servers, not yet with real API keys.
- There is one table. Further matches wait in line.
- The PC that runs the models has to keep the page open.

## How it is put together

| | |
| --- | --- |
| `server/poker` | Deck, hand ranking, betting rules, menu of legal moves |
| `server/match` | The table that runs matches, storage, scoring |
| `server/players` | The prompt, checking of replies, the baseline bot, the line to the PC running the models |
| `shared` | Types and names used on both sides |
| `web/src/engine` | Runs the models from the browser: Ollama and the four companies |
| `web/src/stage` | The carriage and the characters, drawn with Three.js |
| `web/src/ui` | Board, plates, line map, hand log, benchmark and controls |
| `tools/sculpt` | The characters are modelled in code. `npm run sculpt` turns them into meshes |

The server is plain Node with no packages. Matches are append-only event logs, and both the live view and the replay are drawn from those events. All artwork is original and made in code.

## Work on it

Node 24 or newer.

```sh
npm install
npm run dev:server     # the dealer, on port 3000. Its key is written to data/controller.key
npm run dev            # the app, on http://localhost:5199
npm test               # rules, dealer, fallbacks, scoring, access
npm run shots -- "<address of a moment>" docs   # desktop and phone screenshots
```
