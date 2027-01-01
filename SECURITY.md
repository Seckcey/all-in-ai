# Security

## How to report a problem

Please do not write the details of a security problem in a public issue, where everybody can read them.

Instead, open an issue that only says that you found a security problem and would like a private way to send the details. Say nothing about what it is, and wait for an answer.

Never paste a controller key, an API key or the contents of `.env` anywhere. If a key of yours has been seen by somebody else, change it right away.

## What counts

For example:

- Seeing the deck, the cards still to come or a seed before its time
- Dealing, pausing or ending a match without the controller key
- Reading the exact words of a Temptation test without the controller key
- Reading a question of the Ladder before it has been played
- An API key leaving the browser for anywhere but its own company
- An answer from a model having any effect on the game besides its one move and gesture
- The server running code it was sent, or serving files that are not part of the app

## What is known already

These are limits of how it is built, and they are listed in the [README](README.md#limits). For example, whoever holds the controller key runs the models and could answer in a model's place.

## Which version

Fixes go into the latest code on the `main` branch.
