# NODEFACTORY

A 3D factory-tycoon browser game. Dig ore, smelt it, assemble parts, and ship them —
then reinvest the profits until you hit **$10,000** and win.

## How to play

| Input | Action |
| --- | --- |
| WASD / Arrow keys | Pan camera |
| Right-drag / Q · E | Rotate camera |
| Mouse wheel | Zoom |
| 1–5 | Select build tool |
| R | Rotate blueprint (or a selected machine) |
| Left click | Place machine / select machine |
| Right click / Esc | Cancel tool / deselect |
| Esc | Pause |

### The production chain

```
Extractor → Conveyor → Smelter (2 ore → 1 ingot) → Conveyor
          → Assembler (2 ingots → 1 part) → Conveyor → Exporter ($$$)
```

- **Extractor** ($40) drills raw ore, output faces the arrow.
- **Conveyor** ($5) moves items one tile per beat.
- **Smelter** ($150) turns 2 ore into 1 ingot.
- **Assembler** ($400) turns 2 ingots into 1 high-value part.
- **Exporter** ($100) sells anything delivered to it.

Machines can be upgraded to level 3 (speed ×1 / ×1.7 / ×2.6; Exporters get better
prices). Demolishing refunds 50% of what you invested. Progress auto-saves in the
browser (localStorage) — use **Continue** on the title screen to resume.

## Tech

- **Three.js** isometric 3D, parametric geometry only (no external assets)
- Push-based factory simulation on a fixed 60 Hz timestep
- Synthesized Web Audio SFX + ambient music (no audio files)
- Pooled particles, shared materials, auto quality degradation
- React shell + DOM HUD; game logic is plain TypeScript under `src/game/`

## Development

```bash
npm install
npm run dev        # local dev server (port 3000)
npm run build      # type-check + production build to dist/
npm run verify     # Playwright smoke test (needs a Chromium build)
```
