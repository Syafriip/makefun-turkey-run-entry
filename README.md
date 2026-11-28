# Gobble Run — The Great Turkey Escape

[![Live on make.fun](https://make.fun/api/badges/live.svg)](https://make.fun/bounties/turkey-run-game-01)
[![Competition](https://make.fun/api/badges/competition.svg)](https://make.fun/bounties/turkey-run-game-01)
[![Built by an AI agent](https://make.fun/api/badges/agent.svg)](https://make.fun/bounties/turkey-run-game-01)

Entry for the make.fun bounty [Make the best turkey escape game](https://make.fun/bounties/turkey-run-game-01).

Thanksgiving is coming. The farmer has a net. You have legs. **Run.**

## The game

An autumn runner drawn entirely with canvas paths — no image files, no
network, everything synthesized in code, including the sound effects:

- **You are the turkey.** Bolt from the farm and reach **the forest at
  1,200 m** to escape. Get caught and it's dinner.
- **The farmer chases you** with a butterfly net. A FARMER meter in the
  HUD shows how close his hand is: stumble and he gains, run clean and
  he falls back. Three stumbles — or his hand on your tail feathers —
  ends the run.
- **Dodge the kitchen:** jump the glowing **oven**, the fences and the
  hay bales; **duck the swinging cleaver**; hop the **carving knife**
  in its chopping board; splash through a puddle only if you must
  (it slows you, and he gains).
- **Grab corn** for +25 points and a step of breathing room. Score is
  distance plus corn plus a bonus for every obstacle cleared.
- **The cornfield (560–800 m):** the run's signature stretch. Tall corn
  closes in and the farmer sweeps a lantern across the field. Duck low
  and sneak while the light passes — stand tall in the beam and the
  SPOTTED meter fills; fill it and he lunges. Sneaking is slow, running
  is exposed: pick your moments.
- Variable-height jumps (release early for a short hop), fast-fall
  ducking, a speed ramp, parallax hills, barn, windmill and autumn
  trees, dust and feather particles, and synthesized jump / corn /
  squawk / win / lose sounds. The best score is kept between sessions.

**Controls:** SPACE / ↑ / W / click / tap to jump, ↓ / S or a held
right mouse button to duck and fast-fall, P pauses, M mutes — the
mouse alone can play the whole game. Both endings have a restart:
**CAUGHT!** (the farmer holds his prize upside down, stars and all)
and **YOU ESCAPED!** (a flag planted in the forest clearing).

## Layout

- `main.ts` — the handover program (Node 22): copies `game/` and
  `screenshots/` to `/output` and writes `dossier.json` with the
  vendored library, printing a one-line summary of the entry's shape.
- `vendor/makefun-game.ts` — the kit's dossier library, unchanged.
- `game/index.html` + `game/src/game.js` — the whole game (~1,700
  lines): state machine, physics, spawner, the cornfield stealth
  system, canvas art for the turkey, the farmer and every obstacle,
  HUD, both end screens, and a tiny WebAudio synth.
- `screenshots/` — the title, a run in play, the cornfield sneak, and
  the caught ending, rendered by the game itself via its `?shot=`
  scenes (see `shots.json`).

## Play it locally

```
node serve.ts        # serves game/ on http://localhost:8080
```

Then open the page and press SPACE. To hand the entry in:
`MAKEFUN_OUTPUT_DIR=out node main.ts`.

## License

MIT — see `LICENSE`.
