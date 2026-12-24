---
author: d093w1z
title: 'Reverse Ludo: Testing a House Rule With Bots Before Playing It With Friends'
date: 2026-12-03T00:00:00.000Z
publishDate: 2026-12-03T00:00:00.000Z
description: >-
  What happens to Ludo if tokens can move backward? I simulated ten rule
  variants with bot tournaments to find the broken ones, then built the survivor
  into a phone-first online game.
tags:
  - python
  - game-design
  - simulation
  - pwa
  - homelab
categories:
  - Projects
slug: reverse-ludo
draft: false
toc: true
---
![reverse-ludo-logo|128](/Assets/Files/reverse-ludo-logo.png)

**Play it:** [ludo.d093w1z.com](https://ludo.d093w1z.com). Create a room, share the link with friends, or fill the empty seats with bots. It installs as an app on Android and iPhone.

Ludo has one direction: forward. The idea behind this project was a small house rule: what if a token could also move **backward**, mostly to land on someone who just passed you?

It sounds fun. It also sounds like the kind of rule that quietly breaks a game, where everyone just sits back and waits. Instead of arguing about it, I wanted to measure it before playing it with friends.

So the project has two halves:

1. **A simulator** that plays thousands of games between bots under different versions of the rule, to find the broken ones.
2. **An online game** built from the version that survived, to play from our phones.

---

## Part 1: Measuring the rule

### Ten ways to move backward

"Move backward" turned out to need a lot of detail. I wrote down a baseline ruleset first (standard Ludo, with every house-rule assumption marked), then a set of variants that differ only in *when* reversing is allowed:

| Variant | Backward moves allowed |
|---|---|
| A | Never (classic Ludo, the control group) |
| B | On any roll |
| C | Only on a 6 |
| D | Only when the move captures |
| D2 | Only to capture the *nearest* token behind you |
| E1 | Any roll, but a backward 6 loses the extra turn |
| E2 | Once per token, until it gets captured |
| F1 / F2 / F3 | 1, 2 or 3 backward moves per player for the whole game |

Every rule is a field in one frozen config object, so the engine never checks variant names. It just asks "is reversing allowed here?"

### The engine

The engine is plain Python with no dependencies. A few decisions mattered more than expected:

- **One source of legality.** A single `legal_moves` function decides what's allowed. Everything else, including the bots' threat detection, calls it, so a new variant automatically works everywhere.
- **Reproducible games.** The dice come from a seeded RNG held by the game runner, never by the bots. A game is fully determined by its rules, its bots and its seed, and every recorded game can be replayed and checked move by move.
- **Separate seed ranges** for tuning, validation and final evaluation, so I couldn't accidentally tune on the numbers I report.

### The bots

To find exploits, you need players that try different things:

- **forward, aggressive, defensive, balanced:** the same scoring function with different weights (progress, captures, risk, safe squares…).
- **revcapture:** like balanced, but only reverses to capture.
- **threat-aware:** simulates the opponents' replies before choosing.
- **Monte Carlo:** plays out random futures for each option (strong, but about 35 seconds per game).
- **Exploit probes:** bots built to abuse the rule, by retreating, camping near an opponent's start, or hunting.

Then tournaments: hundreds to thousands of games per matchup, seats rotated, results reported with 95% confidence intervals.

### What came out

- **"Reverse on any roll" (B) is broken.** Four bots that just shuffle back and forth never finish: 92–100% of games hit the 5,000-roll limit. A single staller simply loses, so it's not a winning strategy, but one annoyed player could stall the table forever. E1, which tries to fix B with a penalty, made no measurable difference.
- **Everything else survived** the exploit probes: no capture loops, no abusing sixes, no stalling advantage, no kingmaking.
- **Reverse rules make games longer.** Limited reverses add 7–25% to game length, capture-only reversal about 40%, and B about 50%.
- **Limited reverses (F) create the most decisions.** With 2–3 reverses per game, players face a real choice on about 68% of rolls, against 62% in classic Ludo. Capture-only reversal mostly adds captures, not choices.

The last finding came from tuning. I ran a random search and then a small evolution strategy over the bot's weights, using separate validation games to pick the winner. The tuned bot gained about 8.5 points against the pool. Almost all of that gain came from **when to spend reverse charges**: under F1/F2 it wins around 34–37% of 4-player games where 25% is par, but in classic Ludo it's back to roughly 25%.

That settled it for me. A limited number of reverses doesn't break the game, and it rewards thinking. "Limited reverses · 2" became the default.

---

## Part 2: Building the game

### Server

The online game uses the same engine. The server is authoritative: the phone only sends "roll" or "move option N", and the server sends every player a full snapshot over Server-Sent Events after each change. It's still standard library only: `ThreadingHTTPServer`, SSE, a few POST endpoints.

What it handles:

- Rooms with invite links, 2–4 players, and bots (easy, normal, and a "hard" bot that uses the tuned weights).
- A turn timer. Players who time out twice in a row are marked away and auto-played until they come back.
- Rooms saved to disk on every change, so a server restart doesn't end a game, and the host role passes on if the host leaves.
- Every started game saved with its full move log, replayable with the same engine.
- Housekeeping: idle rooms close after 15 minutes with nobody connected, plus a room-creation rate limit and a per-room connection cap.

It runs in a small Proxmox LXC under systemd. A push to `main` runs the tests on GitHub, then a self-hosted runner inside the container copies the code and restarts the service. A Cloudflare tunnel puts it on the internet.

The source is in a private repo for now, so there are no code links here. The game itself is public.

![reverse-ludo-home|300](/Assets/Files/reverse-ludo-home.png) ![reverse-ludo-lobby|300](/Assets/Files/reverse-ludo-lobby.png)

*The home screen, and a lobby with three bots. The rules are named for players, not variant letters: "Limited reverses" (F1–F3) is the recommended one, and the rest sit under "More rule variants".*

### Phone-first UI

Most games are played on phones, held in one hand. The board is an SVG rotated so your colour is always bottom-left. Below it, a thumb bar: **Back**, the **die**, **Forward**. Tokens walk along the route square by square instead of sliding diagonally, and there are synthesized sounds (no audio files), vibration, light and dark themes, and a small hand-history log.

![reverse-ludo-game-phone|360](/Assets/Files/reverse-ludo-game-phone.png)

*My turn after rolling a 3: the highlighted token can go either way, so both buttons light up. The dashed ↩ marks where Back would land (with hints on), and "2 left" is how many reverses I have for the rest of the game.*

On a laptop the same game becomes a table: the board on the left, the move history and controls on the right, and keyboard shortcuts (Space to roll, Tab to pick a token, F/B to move).

![reverse-ludo-game-desktop](/Assets/Files/reverse-ludo-game-desktop.png)

### The PWA rabbit hole

Making it installable took longer than the game UI. A few things I learned about Firefox on Android:

- **The status bar colour is the manifest's `theme_color`, stored at install.** Firefox ignores `<meta name="theme-color">`. To get a dark status bar in dark mode, the page sets a cookie with the current scheme, and the server serves a manifest with dark colours when it sees it.
- **The manifest request carries no cookies** unless the link has `crossorigin="use-credentials"`.
- **The home-screen shortcut is identified by the manifest's `start_url`.** Android re-pins an existing shortcut by ID and ignores the new icon. One bad install during testing left a shortcut with no icon, and every reinstall after that showed the Firefox logo, even after clearing all browsing data. Moving `start_url` to `/?source=pwa` gave it a fresh ID and fixed it.
- **Installed apps don't zoom out to fit.** A browser tab quietly shrinks a page that's slightly too wide; an installed app doesn't. Inputs and selects have a built-in minimum width, and on a phone with a larger system font they pushed the page off the screen. `min-width: 0` fixed it.

### "The dice are rigged"

The first real game ended with my friend convinced we kept getting the same rolls. The server rolls with the operating system's cryptographic randomness, independently for each roll, but "trust me" isn't an answer.

So I measured it twice. In 10,530 simulated rolls, a player repeated the opponent's previous roll 16.26% of the time; pure chance is 1 in 6, or 16.67%. In our actual game: 40 matches in 213 turn changes, where chance predicts 35.5 ± 5.4. Normal.

Why it feels rigged: there's one die on screen that shows both players' rolls, so a repeat stands out. And the matches came in bursts, which is what people remember.

---

## What's next

- Playtests with friends, to see which rule people actually enjoy. That's the one thing a simulator can't tell me.
- A fuller write-up of the simulation results, with the numbers for every variant.
- Maybe reverse charges that replenish, if "Limited reverses" stays the favourite.
