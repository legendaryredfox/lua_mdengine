# Lua scripting for MD Engine

Write event scripts in Lua inside MD Engine (Two Black Cats). The Lua is
transpiled to C when the project builds, so nothing runs a Lua VM on the
Mega Drive (64 KB of RAM). It also adds an inline C event with the same
variable pickers.

## Install

Copy or link the `plugin/` folder into a project as `plugins/lua/`:

```
ln -s $PWD/plugin <project>/plugins/lua
```

No engine files are patched. Tested with MD Engine 1.1.1.

## Events

| Event | Use |
|-------|-----|
| Lua Script | Lua in any script. Cannot `wait`. |
| Lua Script (can wait) | Same, plus `wait(frames)`. Marks the surrounding script as async (actor, trigger, update, thread). |
| C Script | Inline C. `v1`..`v8` name the variables picked in the event. |

Each Lua event has pickers: `v1`..`v8` (engine variables, read and write as
ints), `a1`..`a4` (actors; `self` is always the script owner) and `s1` (a
scene). Only the ones the code mentions are used.

## The language

A typed subset, checked at build time. Mistakes become build warnings with line
numbers, never wrong C.

- Types: `int` (16 bit, wraps), `fix` (8.8 fixed point: `1.5`, range ±127.99), `bool`. A local keeps the type of its first value.
- Conditions must be real booleans (`if x ~= 0`), because Lua treats 0 as true.
- `local`, assignment (also `a, b = b, a`), `if`/`elseif`/`else`, `while`, `repeat`, numeric `for`, `break`, `do ... end`.
- `local function f(a, b) ... return x end`: int parameters, no function values. Each call expands the body in place. A function that calls itself becomes a loop with its own stack of 32 calls; a call deeper than that is skipped and gives 0 (false).
- `wait(60)` (frames, integer literal) or `wait_seconds(0.5)` in the "can wait" event, inside `if` and loops too. Locals become static in a script that waits, so instances of the same script share them.
- Not supported: strings, tables, closures that escape, metatables, coroutines, `goto`, varargs, `^`, floats beyond fixed point.
- `//` and `%` use Lua floor semantics. `+ - *` and bit operations wrap at 16 bits. Shifts follow Lua (a negative count shifts the other way, 64 or more gives 0).
- Division by zero cannot crash the console: `//` and `%` by zero give 0, `/` by zero gives the largest fixed point value of the dividend's sign (0 for 0 / 0). A literal 0 divisor is a build error.

Handlers run as their own scripts: `on_input(1, BTN_A, function() ... end)` and
`on_timer(1, 120, function() ... end)`. The function body cannot see locals of
the surrounding script, only engine variables, actors and constants. Register
handlers once (in a start script, or behind a flag), not every frame.

Calls into the engine are listed in [docs/LUA-API.md](docs/LUA-API.md)
(`actor.*`, `camera.*`, `scene.*`, `math.*`, `log`). Your own C functions:

```lua
--@c s16 limit(s16 v, s16 max)
v1 = limit(v1, 100)
```

put the body in a plugin's `engine/src/plugins/*.c`. Handlers can call it too. The names
`wait`, `wait_seconds` and C keywords are refused.

If two variable slots a script uses point at the same engine variable, the build
warns: a new event starts with every slot on the same variable.

## Develop

```
npm install
npm run build   # bundles src/ into plugin/events/*.js (generated, committed)
npm test        # golden, differential (lua5.4 vs gcc and strict clang), header compile tests
npm run docs    # regenerate docs/LUA-API.md
node tools/e2e.js script.lua v1=7 --build   # real engine export + ROM (needs Steam, xvfb)
```

Notes for contributors are in [docs/](docs/): `ROADMAP.md` (decisions and
verified engine facts), `PLUGIN-FORMAT.md`, `ENGINE-ANALYSIS.md`.

## License

MIT, see [LICENSE](LICENSE). `references/CustomCFunction/` is the official sample
plugin from [MDEngine-Plugins](https://github.com/TwoBlackCatsGames/MDEngine-Plugins)
(MIT, Two Black Cats), kept as a reference with its own license file. The bundled
`luaparse` is MIT. This project is not affiliated with Two Black Cats; it contains
no MD Engine files.
