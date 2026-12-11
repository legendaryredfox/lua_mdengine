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
8. **Distribution** (done as far as verifiable): `npm run package` zips `plugin/`; the official repository format is documented in `PUBLISHING.md`. Submitting is the owner's call.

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
- `//` and `%` use Lua floor semantics in standard C (operands through temporaries; verified against `lua5.4`).
- `+ - *` and bit ops wrap at 16 bits (Lua wraps at 64). Known difference, documented. The C does the operation in `s32` and casts back to `s16`, so it has no undefined behaviour where `int` has 16 bits (LLVM-MOS for the SNES engine). Shifts match Lua exactly on the low 16 bits: counts up to 16 in `unsigned long`, larger ones in `unsigned long long` (64 bit logical, like Lua), a negative count reverses the shift, 64 or more gives 0; a runtime count picks the case at run time.
- Division by zero (the 68000 traps): a non literal divisor is checked. `//` and `%` give 0 (Lua raises an error), `/` saturates to 32767 or -32768 by the dividend's sign, 0 for 0 / 0 (Lua gives inf, -inf, nan). A literal 0 divisor is a compile error.
- Comparing an int with a fixed point value widens the int in `s32` (`(s32)x * 256 > f`); a literal outside the fixed point range folds to 0 or 1, because clang rejects comparisons that are always true or false.
- `math.abs/min/max/clamp` are engine macros that evaluate arguments more than once: an argument that is not a plain name or number goes through a temporary.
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
- Functions: `local function f(a, b) ... end` only (no global functions, no function values, no varargs, no closures that escape). Each call expands the body at the call site (standard C, no nested functions, since events cannot emit file scope code), so they capture and assign enclosing locals; at most 500 expansions per script. A function that calls itself expands, at each call from outside, to a loop with its own stack: every local of its body is declared at the top of the expansion, a call from inside saves them all and a return point on a `s16 stack[32][n]` array and jumps back to the start, a return jumps to the end, which pops a frame and jumps to its return point. Standard C, so it builds with clang. A call that would need a 33rd saved frame is skipped and gives 0 (false). A recursive function declared inside another cannot call the outer one (error). Parameters are ints. Return type is taken from the first `return` (int, bool, or none); all returns must agree and a value-returning function must end with `return`. Recursive call needs a `return` before it so the type is known, unless the function returns no value at all. `return` outside a function is an error. Differential-tested against `lua5.4`.
- Fixed point: type `fix` = the same format as the engine's `ff16`, declared as `s16` (8.8: range -128..127.996, step 1/256; literals are rounded to the nearest step, out of range is an error). Float literals (`1.5`, `3.0`) are `fix`. Mixed int/fix widens the int, like Lua. `int / int` is `fix` (Lua `/` is always float). `fix * fix` goes through `s32`. `//`, `%`, bit ops and `^` reject fix. `math.floor`/`math.ceil` convert to int; `math.abs/min/max/clamp` accept both. Engine bindings and `var[N]` stay int only, so convert explicitly. Locals are fixed at declaration (`int` local cannot take a fix, an `fix` local takes ints). Overflow wraps at 16 bits (very easy at 8 integer bits). Division by zero saturates instead of trapping (see above). Differential-tested against `lua5.4` through `math.floor`.
- Calling user C from Lua (`src/cdecl.js`): a comment directive `--@c s16 limit(s16 v, s16 max)` declares a C function (types `s16`/`int`, `bool`, `ff16`; `void` return). The name becomes callable from Lua; each called function adds `extern ...;` at the top of the script block. Plain identifiers only; a name that is already a built-in binding, `wait`, `wait_seconds` or a C keyword is an error. Handler bodies receive the outer script's directive lines, so they can call the same functions. The C body lives in a plugin's `engine/src/plugins/*.c` (verified to build). Differential-tested with a real definition.
- Actors (verified in real exports): `helpers.actorExpression(id)` returns a C symbol (`__self` for `$self$`, `__a0`.. for picked actors) and the build declares it in the function prologue (`TBCE_Actor* __self = TBCE_SceneGetActor(self | ctx->self)`), in sync and async (wait) scripts alike. The Lua events resolve `self` plus four actor pickers `a1`..`a4` (default `$self$`) lazily, so only referenced handles get declared. Handles are a compile-time type `actor`: only valid as the first argument of `actor.*` calls, never stored. Bindings: `actor.set_position`, `translate`, `get_x/y`, `set_velocity_x/y`, `get_velocity_x/y` (need `TBCE_NEEDS_PHYSICS`, auto-registered), `set_direction`, `get_direction`, `show`, `hide`, `set_frame`, `flip_x`, `flip_y`; constants `DIR_NONE/UP/DOWN/LEFT/RIGHT`. Many of the C macros are multi-statement, safe because calls are emitted as braced statements. `requires` is now also collected for calls used inside expressions. Not done: animations by name, move-to (async), distance, local actor variables, collisions.
- Scenes and engine helper calls (verified): scene references are compile-time script parameters, so the plugin cannot write the C itself (the stock output is `TBCE_SceneRequestChange(params[0], x, y, dir, flipX, flipY)`). The event calls the engine helpers `sceneSwitchUsingScriptValues` / `sceneRestart`. To get that, bindings can be intrinsic: the emitter writes a marker line `//@call {json}` (like `//@wait N`) and `src/luaEvent.js` turns it into the helper call between statement groups. Lua: `scene.change(s1)`, `scene.change_at(s1, x, y, DIR_LEFT)` (x, y literals; direction a `DIR_*` constant), `scene.restart()`. The scene picker field key MUST be exactly `sceneId`: the build only registers scene references for that key; any other key (`s1`, `other`, `sceneId2`, ...) silently resolves to scene 0. Hence one scene picker per Lua event.
- Behavior tests in an emulator (verified): `test/emulator.test.js` builds real ROMs through the engine CLI and runs them in a headless Genesis Plus GX libretro core (`tools/emu/run_rom.c`, a ~100 line libretro host that runs N frames and reads 68k work RAM; `TBCE_Variables` address from the build's `symbol.txt`, low 24 bits). Opt-in: `LUAMD_GPGX_CORE=/path/to/genesis_plus_gx_libretro.so`, a running Steam client, `engine/`, `xvfb-run`; skipped otherwise, so `npm test` stays fast. Build the core outside this repo: `cp -r core libretro Makefile.libretro <tmp>; make -f Makefile.libretro -j8` from a Genesis Plus GX checkout (non commercial license: never vendored here). Findings: the engine's logo scene runs the first ~100 frames and uses `TBCE_Variables[0..1]`, so read after ~400 frames; variable numbering follows first use in the project, so tests mention `v1` then `v2` first; GPGX keeps work RAM 16-bit word swapped (read `s16` at the even address natively). Confirmed in the emulator: arithmetic, loops, recursion (also the explicit stack: two call sites, a call deeper than 32 frames gives 0), shifts with negative and large counts, a runtime zero divisor (no trap, 0 and saturation), int vs fixed point compare, fixed point, `wait` inside `if` (suspended for 900 frames, then resumed), loops with waits, actor position round trip.
- `md-engine run <rom>` (the bundled emulator) fails on this Linux build: it creates its temp `scripts` folder with mode 0644 (no execute bit), then `EACCES ... unlink .../crt-shader.js`. Not our bug; use the libretro runner.
- Input (verified in a real export and in the emulator): `input.pressed(player, button)`, `input.just_pressed`, `input.just_released`; player 1 or 2 (the editor's numbering, emitted as `player - 1`), buttons `BTN_UP/DOWN/LEFT/RIGHT/A/B/C/START/X/Y/Z/MODE` (SGDK `BUTTON_*`), combinable with `|` (true when any matches). The runner can hold buttons with `RUN_ROM_HOLD=<mask>` (libretro joypad ids, RIGHT = bit 7); a held RIGHT is seen by the ROM.
- Blocking engine calls: `actor.move_to(a, x, y, speed [, MOVE_HORIZONTAL | MOVE_VERTICAL | MOVE_DIAGONAL])` (x, y, speed integer literals; default horizontal) suspends the script until the actor arrives. Done through the engine helper `actorMoveToScriptValues` (it writes the pc/poll sequence: `TBCE_ActorMoveTo(...)` polled each frame) via a call marker, and counted as a wait (needs the "can wait" event, makes locals static, allowed inside loops). Emulator-checked: the actor ends at (100, 60) and the script resumes.
- Trap, verified: do NOT pass engine variables (`v1`) as arguments to engine helpers (`wait`, `actor.move_to`, `scene.change_at`). The engine's own optimizer hoists `TBCE_Variables[i]` into a local (`const s16 __cse0 = ...;`) at the first helper use and reuses it later; it cannot see raw C writes made by Lua/C Script statements in between, and the local does not survive the callback returning at a wait. Seen: `v1 = 20; wait(v1); v1 = 100; actor.move_to(self, v1, 40, 2)` moved the actor to x = 1 instead of 100. So these calls take integer literals only. (The same caution applies to any future helper that takes a script value.) The emulator tests also reserve `TBCE_Variables[0..1]` (engine logo scene counters) by mentioning two dummy variables first.
- Fuzz tests (`test/fuzz.test.js`, deterministic seed; `LUAMD_FUZZ_SEED` / `LUAMD_FUZZ_COUNT` to sweep): random integer, boolean and fixed point programs run under `lua5.4` and as host C; they found a real bug (`-(-3)` was emitted as `(--3)`, a C decrement). About 1500 programs agree.
- Portability (`test/differential.test.js`): every differential program is also built with `clang -std=c99 -pedantic-errors -Wall -Wextra -Werror` and UBSan, run, and compared with `lua5.4`, then checked with `clang --target=msp430` (16 bit `int`, standing in for the SNES engine's LLVM-MOS, which the maintainers say accepts what clang 23 accepts). Conditions drop their outer parentheses (`if (a == b)`, clang's `-Wparentheses-equality`).
- Control flow fuzz (`test/fuzz_flow.test.js`): nested `if`/`elseif`/`else`, bounded `while`/`repeat`/numeric `for` (positive and negative steps), `break`, shadowing, swaps, local functions including recursion, and `wait()` (no-op in plain Lua, so it exercises the static-locals path). Safe by construction (every stored value is `(expr) % 50`, loops carry a counter) so no model of the program is needed; the C is built with UBSan (`-fsanitize=undefined`) and must print the same as `lua5.4`. Generator mistakes found along the way were test bugs, not transpiler bugs.
- Timed camera calls (blocking, call markers, literals only): `camera.scroll_to(x, y, speed)` (`cameraScrollToScriptValues`; polls `TBCE_CameraScrollTo`), `camera.shake_for(frames, magnitude, horizontal, vertical)` (`cameraShakeScriptValue`; starts the shake, waits, stops it). The helpers enable `TBCE_NEEDS_CAMERA` themselves. Emulator-checked: the script stays blocked 600 frames, then continues. Camera flash is not bound (needs palette colors).
- Handlers (owner's choice: named blocks inside one event), verified in real exports and the emulator: `on_input(player, BTN_A | BTN_B, function() ... end)` and `on_timer(timer, frames, function() ... end)`. The function body is cut out of the source (luaparse `ranges`), checked as its own script (errors come back with the outer line numbers, prefixed `in on_input handler:`), and the event passes the stock helpers (`inputScriptSet`, `timerScriptSet`) a synthetic one-event script: a `PLUGIN_LUA_SCRIPT_ASYNC` event with the same pickers and the body as `code`. The engine compiles it through our event again, so handlers can `wait`, nest further handlers and use actors. Handlers cannot see locals of the outer script (separate C functions). The engine gives handler scripts with identical bodies one shared callback and distinct bodies their own, nested handlers included (verified 2026-12-11); handlers can call `--@c` functions (ROM built with a plugin C file). Facts: input handlers fire on a fresh press (a button held since frame 0 never triggers), timers repeat; registering inside an update script restarts the timer every frame, so guard registration (`if v2 == 0 then v2 = 1 ... end`) or use the start script. The runner got `RUN_ROM_HOLD_FROM=<frame>` for presses at a given frame.

## Next

1. (done) actor scripts, async callbacks and emulator runs. `log()` (`kprintf`) output cannot be captured: Genesis Plus GX has no KMod/KDebug port (checked `vdp_ctrl.c`); BlastEM supports it but is not scriptable headless here. Tests read variables from RAM instead.
2. More bindings (actor needs a `TBCE_Actor*` story; scene change; timed camera calls need suspension). Open: how a project gets `TBCE_NEEDS_CAMERA` defined (probably set when a stock camera event is used; unverified).
3. (done) Named editor variables via `v1`..`v8`.
4. Suspension (milestone 6).

## Objective: C coding capabilities

Added 2026-10-13 by the owner: give the engine real C coding capabilities, not only Lua. Starting facts:

- Stock `EVENT_INLINE_C` already pastes a C snippet into the script callback (`eventInlineC.js`, only light delimiter checks, no access to named variables or typed bindings).
- The sample plugin (`references/CustomCFunction`) shows the other route: C files under `plugin/engine/src/plugins/` plus an event that calls them.
- `md-engine export:source` produces an editable C project and `md-engine build` compiles it, so a C workflow outside the editor exists.

Candidate work (not started, scope to be confirmed with the owner):

1. (done; ROM built end to end 2026-12-11 with actor velocity calls) `PLUGIN_C_SCRIPT` event (`src/eventC.js`): C code with the same `v1`..`v8` pickers as the Lua event. Names are replaced by the parenthesized C lvalue (`src/cvars.js` skips comments, strings, member access); unpicked names warn. Engine modules are enabled automatically (`src/cmodules.js`): the snippet's API names (`TBCE_Camera*`, `Timer*`, `Tween*`, `Thread*`, `Particle*`, `Projectile*`, `Pathfind*`, `Array*`, `Physics*`, and the actor velocity and acceleration accessors, whose fields exist only with physics) call `registerCDefine("NEEDS_X")`, comments and strings ignored (verified: `TBCE_CameraShake` in a C Script builds). Modules guarded by several switches (collisions, dialogue, ...) are not guessed. Lua side: see `--@c` directives.
2. (Lua calling C done via `--@c` directives) Still open: shipping a user C library with the plugin; parsing real headers instead of one-line directives.
3. Better diagnostics for C snippets (compile-check against the real TBCE headers with the engine's `m68k-elf-gcc`, the way `test/engine-headers.test.js` does).
4. (verified) Plugin `engine/src/plugins/*.{c,h}` land in `src/plugins/` of the exported project and compile, but scene code does not include their headers: the event must emit prototypes itself.

## Suspension (milestone 6, done for top-level waits)

Verified in a real export of an actor `onUpdate` script (2026-10-13). The engine compiles such a script to `bool actor_0_update(TBCE_ScriptContext* ctx)` with a jump table (`switch (ctx->pc) { case 1: goto ..._L1; ... }`), and each `wait` becomes:

```
TBCE_SetCtxWaitCounter(10);
ctx->pc = 2; actor_0_update_L2:
if ((TBCE_GetCtxWaitCounter() > 0)) { return false; }
```

Engine facts: events that suspend export `asyncEvent: true`; `helpers.wait(scriptValue, "frames" | "time")` emits the block above and numbers the labels (the script value is `{type:"number", value:n}`, a bare number throws "Unrecognized ScriptValue type"). `scene_N_start()` is a plain `void` function without this machinery.

What we do:

- Second event `PLUGIN_LUA_SCRIPT_ASYNC` "Lua Script (can wait)" (`asyncEvent: true`; built from `src/luaEvent.js`). The plain "Lua Script" event warns and emits nothing when the code has `wait`, because the flag is per event module and would make every script async.
- `wait(n)`: a statement anywhere in the Lua code (inside `if`, `while`, `for`, `repeat`), `n` an integer literal 0..3600 frames. Not inside a local function (clear error).
- The transpiler emits one continuous C block and a marker line `//@wait N` at each wait. The event ends the current statement group, calls the engine's `wait` helper (which emits the resume label inside the nested block; C allows `goto` to a label inside a nested block) and starts a new group, so the engine owns the `pc` numbering. Verified in a real export: waits inside `for`/`if`/`while` build into a ROM.
- When a script has any wait, every `local` (outside functions) is declared `static` (`static s16 n; n = init;`), because the callback returns at a wait and re-enters through the jump table; a `for` that contains a wait uses static `s32` counters and a static loop variable. Static storage is shared by every instance of the script (an actor script used by several actors shares them). Block scope keeps names from clashing between Lua events.
- Differential-tested with `wait` as a no-op (same results as `lua5.4`), including waits in loops.

`wait_seconds(0.5)` (number literal 0..60) uses the engine's `"time"` unit (`TBCE_ScaleDuration`, 1.5 s became 90 frames); emulator-checked (10 s still waiting at frame 400, done by 1000).

Not done: waiting on tweens, threads, `wait` in scene start scripts (check how the engine builds an async scene start).
