# Roadmap and design decisions

## Decision: Lua to C transpiler as an events plugin

Options considered:

| Option | Verdict |
|--------|---------|
| A. Transpile Lua to C inside an event plugin's `compile()` | **Chosen.** No app patching, no runtime RAM cost, survives updates. |
| B. Embed the Lua VM (compile `lua.c` with m68k-gcc via an engine plugin) | Rejected for now. 64 KB RAM. Fallback only. |
| C. Patch the app (editor, compiler) | Rejected. Main process is bytecode, breaks on Steam updates. |

## Scope for v1 (typed subset)

- integers and fixed point numbers, locals, arithmetic, comparisons, `and`/`or`/`not`
- `if`/`elseif`/`else`, `while`, numeric `for`, `break`
- calls to a table of bound engine functions (`actor.set_position(...)`, `camera.shake(...)`, ...)
- engine variables read/write
- NOT in v1: dynamic tables, strings, closures, metatables, coroutines, varargs

Unsupported syntax must produce a clear compile warning with line numbers, never silent wrong C.

## Milestones

1. **Walking skeleton** (done): `plugin/` with plugin.json, engine.json, `eventLua.js` stub that warns and emits comments.
2. **See real output** (done, 2026-10-13): headless via `xvfb-run md-engine --no-sandbox export:source|build` (see `tools/e2e.js`). Plugin loads in the real app (sandbox ok), generated C lands inside `scene_N_start()`, a ROM builds. Variables resolved (see below). Still open: `self`, async scripts, where plugin `engine/src/plugins/*.c` land.
3. **Parser** (done, sandbox check pending): luaparse 0.3.1 bundled by esbuild into `plugin/events/eventLua.js` (no `require`, no Node APIs in the bundle). Still unverified: loads inside the app's plugin loader.
4. **Emitter** (done for v1 core): `src/{parser,emitter,bindings,transpile,eventLua}.js`; `npm run build` bundles to `plugin/events/eventLua.js`; `npm test` runs golden tests plus differential tests (same program under `lua5.4` and host `gcc`, outputs compared). Generated C also passes `m68k-elf-gcc -fsyntax-only`.
5. **Bindings**: start with what stock events already emit (read their `compile()` call sites).
6. **Suspension**: design how `wait`/tween style calls work (`TBCE_ScriptContext` async). Maybe split a Lua script at wait points into multiple callbacks.
7. **Editor polish**: Lua highlighting for the code field if possible without patching the app. Likely not possible (Prism grammar is bundled), so skip.
8. **Distribution**: package for the plugin repository format (`repository.json`).

## Risks

- Helper API is bytecode: breaks silently on engine updates. Pin tested engine version (1.0.9) in docs.
- Plugin sandbox may forbid parts of a parser or limit size. Verify at milestone 3.
- Async scripts (milestone 6) are the hardest part.

## Workflow rules

- Never edit `engine/` or `engine-src/`.
- Keep the final plugin dependency free at runtime.

## Transpiler semantics (implemented)

- Types: `int` (C `s16`, range -32768..32767, literals outside it are errors) and `bool`. Fixed per local at declaration.
- Lua treats `0` as true, so `if`/`while` conditions and `and`/`or`/`not` operands must be `bool`; otherwise compile error. Compare explicitly (`x ~= 0`).
- `//` and `%` use Lua floor semantics via GCC statement expressions (verified against `lua5.4`).
- `+ - *` and bit ops wrap at 16 bits (Lua wraps at 64). Known difference, documented.
- `for` uses an `s32` counter and a fresh `s16` copy of the loop variable per iteration (Lua semantics, no wrap at 32767).
- Any error diagnostic means no C is emitted at all, only warnings.
- Not yet: strings, tables, functions, `goto`, async calls.
- Bindings (`src/bindings.js`): `log(n)` (`TBCE_LogParam`) and non-blocking `camera.*` (`set_position`, `set_offset`, `set_deadzone`, `set_bounds`, `set_lerp`, `shake`, `stop_shake`, `stop_follow`, `reset`). Signatures taken from `appData/engine/modules/TBCE_Camera.h`. Add entries only after seeing the C side.
- A binding may set `requires: "<MACRO>"`. The emitter then writes `#ifndef MACRO` / `#error` so a project without that engine module fails with a clear message, not an implicit declaration error. Camera needs `TBCE_NEEDS_CAMERA`.
- `test/engine-headers.test.js` compiles transpiled calls against the real TBCE headers with the engine's `m68k-elf-gcc` (skipped without `engine-src/`; `TBCE_Globals.h` is stubbed because it is generated per project).
- Engine variables (verified in a real export): the build remaps variable ids to dense `TBCE_Variables[]` indexes in order of first use (ids `7`, `12`, `3` became 0, 1, 2) and sizes `TBCE_VARCOUNT` to the count, so raw indexes are meaningless. The Lua event therefore has eight variable pickers `v1`..`v8`; Lua uses them by name (ints, read/write). The event resolves a name with `helpers.variableAccess(id)` (returns the C lvalue, e.g. `TBCE_Variables[1]`, and registers the usage). Only names the script mentions are resolved. Replaced the earlier raw `var[N]` syntax.
- Engine modules: bindings with `requires` make the event call `helpers.registerCDefine("NEEDS_CAMERA")`, which writes `#define TBCE_NEEDS_CAMERA 1` into `TBCE_Globals.h` (the helper adds the `TBCE_` prefix). Verified: a camera script builds into a ROM. The `#error` guard stays as a safety net.
- `repeat ... until cond`: emitted as `do { body; if (cond) break; } while (1);` so the condition sees body locals. Multiple assignment needs equal counts and goes through temporaries (swap works). Both verified against `lua5.4`.
- Math bindings (`TBCE_Math.h` macros, always available): `math.abs`, `math.min`, `math.max` (match `lua5.4`, differential-tested), `math.clamp` (extension). Trig from `TBCE_Math.c` (verified: degrees, wrapped mod 360; the `ANGLE_*` 0..255 constants in the header are a different unit): `math.sin100(deg)`, `math.cos100(deg)` (value * 100), `math.atan2_deg(y, x)` (0..359). Named differently from Lua's `sin`/`cos`/`atan` on purpose (radians, floats).
- Functions: `local function f(a, b) ... end` only (no global functions, no function values, no varargs, no closures that escape). Emitted as GCC nested C functions, so they capture and assign enclosing locals and may recurse; called directly only (no trampolines). Parameters are ints. Return type is taken from the first `return` (int, bool, or none); all returns must agree and a value-returning function must end with `return`. Recursive call needs a `return` before it so the type is known. `return` outside a function is an error. Differential-tested against `lua5.4`.
- Fixed point: type `fix` = engine `ff16` (8.8 in an `s16`: range -128..127.996, step 1/256; literals are rounded to the nearest step, out of range is an error). Float literals (`1.5`, `3.0`) are `fix`. Mixed int/fix widens the int, like Lua. `int / int` is `fix` (Lua `/` is always float). `fix * fix` goes through `s32`. `//`, `%`, bit ops and `^` reject fix. `math.floor`/`math.ceil` convert to int; `math.abs/min/max/clamp` accept both. Engine bindings and `var[N]` stay int only, so convert explicitly. Locals are fixed at declaration (`int` local cannot take a fix, an `fix` local takes ints). Overflow wraps at 16 bits (very easy at 8 integer bits). Division by zero is a trap on m68k, not `inf`. Differential-tested against `lua5.4` through `math.floor`.
- Calling user C from Lua (`src/cdecl.js`): a comment directive `--@c s16 limit(s16 v, s16 max)` declares a C function (types `s16`/`int`, `bool`, `ff16`; `void` return). The name becomes callable from Lua; each called function adds `extern ...;` at the top of the script block. Plain identifiers only; a name that is already a built-in binding is an error. The C body lives in a plugin's `engine/src/plugins/*.c` (verified to build). Differential-tested with a real definition.

## Next

1. Milestone 2 follow-ups: how `self` / actor scripts look in C; async scripts (`wait`) as callbacks; run the ROM in the emulator and check `TBCE_LogParam` output.
2. More bindings (actor needs a `TBCE_Actor*` story; scene change; timed camera calls need suspension). Open: how a project gets `TBCE_NEEDS_CAMERA` defined (probably set when a stock camera event is used; unverified).
3. (done) Named editor variables via `v1`..`v8`.
4. Suspension (milestone 6).

## Objective: C coding capabilities

Added 2026-10-13 by the owner: give the engine real C coding capabilities, not only Lua. Starting facts:

- Stock `EVENT_INLINE_C` already pastes a C snippet into the script callback (`eventInlineC.js`, only light delimiter checks, no access to named variables or typed bindings).
- The sample plugin (`references/CustomCFunction`) shows the other route: C files under `plugin/engine/src/plugins/` plus an event that calls them.
- `md-engine export:source` produces an editable C project and `md-engine build` compiles it, so a C workflow outside the editor exists.

Candidate work (not started, scope to be confirmed with the owner):

1. (done, unit-tested only; e2e pending a running Steam) `PLUGIN_C_SCRIPT` event (`src/eventC.js`): C code with the same `v1`..`v8` pickers as the Lua event. Names are replaced by the parenthesized C lvalue (`src/cvars.js` skips comments, strings, member access); unpicked names warn. Not yet: module `requires`. Lua side: see `--@c` directives.
2. (Lua calling C done via `--@c` directives) Still open: shipping a user C library with the plugin; parsing real headers instead of one-line directives.
3. Better diagnostics for C snippets (compile-check against the real TBCE headers with the engine's `m68k-elf-gcc`, the way `test/engine-headers.test.js` does).
4. (verified) Plugin `engine/src/plugins/*.{c,h}` land in `src/plugins/` of the exported project and compile, but scene code does not include their headers: the event must emit prototypes itself.

## Suspension design notes (milestone 6, not started)

Read from `appData/engine/ScriptContext/TBCE_ScriptContext.{h,c}` (verified in source, not yet seen in a real export):

- A script is `bool cb(TBCE_ScriptContext* ctx)`; returning `true` means finished (`pc` reset to 0), `false` means call me again next frame.
- State lives in the context: `pc` (resume point), `waitCounter` (frames, decremented by the engine before the callback runs again), `helperPC[]`/`depth` for nested script calls, `self`, `overlapping`.
- `scene_N_start()` is a plain `void` function (seen in a real export), so waits only make sense in async scripts (actor/trigger/thread/timer/update), which use the callback form.
- Helper names seen via `Object.keys(helpers)`: `getNextLabel`, `labelPreDefine`, `labelDefine`, `labelGoto`, `wait`. The engine's own compiler therefore numbers resume points itself.

Plan: split a Lua script at top-level `wait(n)` calls (statement level only, not inside loops at first). Segment k becomes a `case` guarded by `ctx->pc`; locals that live across a wait become `static` in the callback (shared across instances: document). The Lua event must call the engine helper `wait` between raw segments instead of inventing its own `pc` numbers.

Blocked on: one real export of a stock `wait` event inside an actor script (to see exact C: `switch (ctx->pc)`, macros, how `wait` helper formats). Needs a running Steam client for `md-engine export:source`.
