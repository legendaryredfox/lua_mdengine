# Changelog

## Unreleased (plugin version still 0.1.0)

### Events

- Lua Script, Lua Script (can wait), C Script. Variable pickers `v1`..`v8`, actor pickers `a1`..`a4` (and `self`), one scene picker `s1`.

### Lua language

- Typed subset: `int` (16 bit), `fix` (8.8 fixed point), `bool`; locals, multiple assignment, `if`, `while`, `repeat`, numeric `for`, `break`, `local function` with `return` and recursion.
- `wait(frames)`, `wait_seconds(s)` and blocking `actor.move_to` inside `if` and loops (locals become static in such scripts).
- Call your own C functions with `--@c` directives.

### Engine bindings

- `math.*` (abs, min, max, clamp, floor, ceil, random, sin100, cos100, atan2_deg), `actor.*`, `camera.*`, `scene.*`, `input.*`, `log`. See `docs/LUA-API.md`.
- Engine modules (camera, physics, palette cycle, line wave) are enabled automatically.
- Engine 1.1.0+ effects: `palette.cycle_start/cycle_stop` (constants `CYCLE_FORWARD/BACKWARD/PINGPONG`), `scroll.wave_start/wave_stop` (constants `PLANE_A/B`, `AXIS_HORIZONTAL/VERTICAL`). C Script detects `TBCE_PaletteCycle*` and `TBCE_LineWave*` too.

### C Script

- Same pickers as Lua; engine modules enabled from the API names the code uses.

### Tooling

- `npm test`: golden, differential (`lua5.4` vs `gcc`), real engine header compile tests; opt-in emulator tests (`test/emulator.test.js`) that run built ROMs headless.
- `tools/e2e.js` (real engine export and build under xvfb), `npm run docs`, `npm run package`.

### Known limits

- No strings, tables, closures that escape, coroutines, `goto`, varargs.
- Arguments of `wait`, `actor.move_to`, `scene.change_at` must be literals: the engine's optimizer caches variables behind our back (see `docs/ROADMAP.md`).
- `log()` output cannot be captured in the test emulator.
- Tested against MD Engine 1.1.1 only (1.0.9 before 2026-11-16).
