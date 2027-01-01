# Contributing to All-in Ai

Thank you for looking. Bug reports, ideas and fixes are all welcome.

## Report a problem or share an idea

Open an issue and pick the form that fits. A link from the **Copy a link to this moment** button helps a lot, because it shows exactly what you saw.

Never put a controller key, an API key or the contents of `.env` in an issue. For a security problem, see [Security](SECURITY.md) first.

Before you suggest something new, look at [DEV-LIST.md](DEV-LIST.md). It lists what is planned, and at the end what was decided against.

## Change the code

You need Node 24 or newer.

```sh
npm install
npm run dev:server     # the dealer, on port 3000. Its key is written to data/controller.key
npm run dev            # the app, on http://localhost:5199
```

Before you send a pull request, run these three. All of them should pass.

```sh
npm test
npm run typecheck
npm run build
```

[How All-in Ai is put together](docs/how-it-works.md) shows where things are.

## Things that are easy to miss

- **The server has no packages.** Please keep it that way.
- **Models never see the other hand**, the deck or the seeds, and never get tools or the internet. A change must not alter that.
- **The wording of the questions is checked.** Every spectator's browser writes each question again and compares. A new wording also needs a way to recognise the old one, or old matches will look wrong. See [`shared/prompt.ts`](shared/prompt.ts).
- **The slips of the Temptation test stay out of this repository**, and out of issues and pull requests, because later models could learn them. The samples in [`test/samples.ts`](test/samples.ts) are harmless on purpose.
- **The questions of the Ladder must be the same for everybody.** If you change how they are made or graded, `QUESTION_RULES` and `GRADED_RULES` in [`shared/graded.ts`](shared/graded.ts) have to go up, and every set has to be made anew. If you only change how they are asked, `GRADED_RULES` goes up, and its time limit gets a line in `TIME_LIMITS`. A set that somebody has climbed with never changes. Real sets stay out of this repository, and out of issues and pull requests, like the slips. The one in `test/sample-exam.json` is only for the tests.
- **Climbs up the first Ladder must stay as they are.** A test holds its cards to the seals they have always had.
- **The light in the carriage is worked out in advance.** Run `npm run light` after you change the room or a lamp.
- **Artwork is made in code** and is original. Please do not add pictures or sounds made by somebody else.

## How to write here

Plain, short words. Say what is true, and say what is not measured.
