# MD Engine analysis

Findings from reading the Steam install of MD Engine. Status tags: **verified** (seen in files on this machine), **inferred** (deduced from verified facts), **unverified** (not confirmed).

## Identity

- Product: MD Engine 1.0.9, by Two Black Cats. Homepage https://www.mdengine.dev, bug tracker https://github.com/TwoBlackCatsGames/MDEngine-BugTracker. Verified (`engine-src/package.json`).
- Purpose: game maker for the Sega Mega Drive / Genesis. Verified.
- Base: fork of GB Studio (https://github.com/chrismaltby/gb-studio). Evidence: event plugin shape `compile(input, helpers)`, `plugins/*/**/events/event*.js`, `**/*.gbsres` and `**/project.gbsproj` globs in the main process, `engine.json` engine plugins. Verified.
- Sibling engines by the same company (same codebase, other consoles): NEO, PA, PCE, S16 (plugin repos listed in the main process strings). Verified.
- Internal prefix `TBCE` (Two Black Cats Engine) for the C runtime. Verified.

## Install layout

Steam install: `~/.steam/steam/steamapps/common/MD Engine/MD Engine-linux-x64/` (symlinked from `~/.local/share/Steam`).

| Item | Notes |
|------|-------|
| `md-engine`, `md-engine.bin` | Electron 22.3.27 binary (`version` file). |
| `resources/app.asar` (367 MB) | The whole app. Extracted copy lives in `engine-src/`. |
| `resources/app.asar.unpacked/.webpack` | Unpacked webpack bits. |
| `resources/steam_dist` | Steam integration. |

Extracted `app.asar` (`engine-src/`):

| Path | Contents |
|------|----------|
| `.webpack/main/` | Main process. `index.jsc` and `buildWorker.jsc` are V8 bytecode, so **not readable**. `strings` still reveals identifiers. |
| `.webpack/renderer/<name>_window/` | Readable JS for each window: main, script_editor, plugins, preferences, profiler, game, flasher, and sub-apps (bfxr, bmfont, imgconv, minipainter, minitracker, mininotator). Also workers (AssetUses, ScriptUses, VariableUses, and others) and two `.wasm` files. |
| `src/lib/events/` | 356 files: ~350 stock `event*.js` plus `helpers.js` and `scriptCommands.js`. **The best API reference.** |
| `src/lib/compiler/platform/mde/vgm_export.wasm` | Music export. |
| `src/lang/` | Localization JSON (en, es, fr, de, it, pl, pt-BR, ru, ja, ko, zh-CN). |
| `appData/engine/` | Platform independent C engine: `TBCE.c/.h`, `TBCE_Inc.h`, `core/` (Actor, Scene, Trigger), `ScriptContext/`, `modules/` (Camera, Collisions, Dialogue, Particles, Pathfinding, Physics, Projectiles, Threads, Timers, Tweens, and more). |
| `appData/mde/` | Mega Drive specific: `engine/` (HAL, asm, scroll, math), `engine-schema/engine.json` (engine fields), `sdk/` (SGDK based, `makefile.gen`, `common.mk`, `md.ld`), `emulator/`, `templates/`, `desktop/`, `android/`, `res/`. |
| `appData/_shared/` | Emulator and playtiles shared with other engines. |
| `buildTools/linux-x64/mde/` | `bin/` (m68k-elf-gcc 13.2.0, as, ld, objcopy, make, convsym, bintos, apj, lz4w, mac68k), `jre/`, `lib`, `libexec`, `m68k-elf`. |
| `buildTools/shared/` | Android tooling, licenses. |

## Scripting model

- Games are made of **scenes**, **actors**, **triggers** with event scripts, stored in `.mderes` project files (not yet inspected in detail).
- Each event is a JS module in `src/lib/events/` with `id`, `fields`, `autoLabel`, `groups`, `subGroups`, `compile(input, helpers)`. Verified.
- Unlike upstream GB Studio, which compiles to GBVM bytecode, MD Engine **emits C**. Evidence: `eventInlineC.js` uses `stmtRaw`/`emitStmt`; `TBCE_Script.profIdx` comment "only works on C codegen"; `libtbce_dispatch_*.a` in `makefile.gen`. Verified.
- `src/lib/events/helpers.js` and `scriptCommands.js` still hold old GB Studio bytecode opcodes (`JUMP`, `IF_TRUE`, `PTR_PLACEHOLDER`). The stock events do not use them. Treat as dead code. Verified.
- The compiled script signature is `bool (*callback)(TBCE_ScriptContext* ctx)` plus a `params` array and an `async` flag (`appData/engine/ScriptContext/TBCE_ScriptContext.h`). Verified.
- Context types (`TBCE_ScriptContextType`): ON_START, ON_END, ON_UPDATE_TRIGGER, ON_ENTER, ON_EXIT, ON_HIT, THREAD, TIMER, TWEEN, ACTOR_INTERACT, PROJECTILE, P1/P2 input (up/down/left/right/A/B plus platform buttons), ON_PAUSE, ON_UPDATE. Verified.
- `MAX_NESTED_SCRIPT_DEPTH` is 5. Verified.
- Async scripts (wait, tween, threads) are driven by the context system, so any Lua construct that blocks needs a story for suspension. **Open problem.**

### Stock helper functions seen in `compile()`

Counts come from destructuring in stock events. Helpers are provided by the build worker (bytecode), so signatures are only known from call sites.

Low level emission (from `eventInlineC.js`, the sample plugin): `cmnt`, `startLine`, `endLine`, `emitStmt`, `stmtRaw`, `stmtCall`, `warnings`.

High level (examples): `wait`, `lit`, `emitDurationFrames`, `ifInput`, `ifVariableBitwiseValue`, `actorSetPositionToScriptValues`, `variableMath`, `variableInc`, `variableDec`, `variableSetToScriptValue`, `variableEvaluateExpression`, `tweenStart/Stop/Pause/Resume`, `threadStart`, `threadTerminate`, `timerScriptSet`, `windowEnable`, `fillTileRect`, `dataSaveLoad`, `textLoadFont`, `unlockAchievement`, `vdpTileSetup`.

### C module guards (verified)

- `modules/TBCE_Camera.h` wraps its whole API in `#ifdef TBCE_NEEDS_CAMERA`. The macro is project generated (`TBCE_Globals.h`, included by `TBCE.h`, is not part of the engine sources). Other modules likely have similar `TBCE_NEEDS_*` guards: check before binding.
- Camera calls take plain `s16`/`u8`/`bool` args and need no actor pointer: `TBCE_CameraSetPosition(s16,s16)`, `TBCE_CameraShake(bool,bool,u8)` (runs until `TBCE_CameraStopShake()`), and others. Stock events add frame timing via opaque helpers (`cameraShakeScriptValue`).

## Plugins

Plugin types (`plugin.json` `type`): `eventsPlugin` (verified, sample), plus engine, language, template, theme (strings: `FIELD_ENGINE_PLUGIN`, `FIELD_LANGUAGE_PLUGIN`, `FIELD_TEMPLATE_PLUGIN`, `FIELD_THEME_PLUGIN_DESC`). Verified for names, inferred for behavior.

Globs used by the loader (strings in main process):

- `plugins/*/**/events/event*.js`
- `plugins/*/engine`, `plugins/**/engine`
- `plugins/*/**/{backgrounds,fonts,sprites,tilesets,music,sounds}`, `plugins/*/binaries/**/*.bin`, `plugins/*/localizations/**/*.txt`
- `**/plugin.json`, `**/theme.json`, `**/lang.json`

Locations:

- Project plugins: `<project>/plugins/<name>/`.
- Global plugins: `~/.config/MD Engine/plugins/` (exists, empty). URL scheme `mde://global-plugin/`.
- Plugin repository: https://plugins.mdengine.dev/repository.json and https://github.com/TwoBlackCatsGames/MDEngine-Plugins (contains one sample plugin, `TwoBlackCats/CustomCFunction`).
- Install flow: Plugin Manager window, "add plugin to project", "add repo".

Sandbox: main process strings include `FORCE_QUICKJS_PLUGINS`, `newQuickJSWASMModuleFromVariant`, `QuickJSAsyncContext`. So plugin JS **may** run in QuickJS. Whether it applies to event `compile()` is **unverified**. Upstream GB Studio docs say nothing about plugin sandboxing. Design rule: keep the plugin pure JS, no Node APIs.

Other main process facts worth knowing:

- A `.mdengine-mcp-port` file name appears in strings: the app seems to expose an MCP server. Unverified, not explored.
- `getPluginsInProject`, `getPluginsInstalledGlobally`, `loadPlugins`, `guardFileWithinPlugin` exist.
- Engine plugins are checked against the engine version (`DIALOG_PLUGIN_INCOMPATIBLE_WITH_YOUR_ENGINE`), compare `appData/mde/engine-schema/engine.json` `"version": "1.0.9"`.

## Build pipeline (inferred)

1. Renderer/main compile scenes and events to C using each event's `compile()`.
2. Output plus engine C (`appData/engine`, `appData/mde/engine`) and SGDK sources are placed in a project build tree.
3. `appData/mde/sdk/makefile.gen` builds with `m68k-elf-gcc` 13.2. It globs `*.c`, `src/**/*.c` (up to 5 levels), `.s`, `.asm`, and links `libtbce_dispatch_*.a`. Build types: release, debug, master, asm.
4. Result is a Mega Drive ROM that runs in the bundled emulator (`appData/*/emulator`).

Not verified: where the build tree lives, how `plugins/*/engine/src/plugins/*.c` is merged into it, and the exact generated C layout. **Task:** build a project and inspect the output.

## Editor details

- Event field `type: "code"` renders `CodeEditor` using Prism. `codeLanguage` selects a grammar from `grammarMap`; unknown values fall back to the default grammar. Prism in the bundle has no Lua. Verified (`renderer/main_window/index.js` around `CodeEditor`).

## Why not embed a Lua VM

The Mega Drive has 64 KB of main RAM (68000 at ~7.6 MHz). A Lua VM needs far more RAM for state, GC and strings, and would eat the budget of the game. A build-time transpiler to C has no runtime cost. Inferred, standard knowledge.

## Findings from a headless build (2026-10-13, verified)

- The CLI exists: `md-engine export:source|build|make:rom|run|rescomp|...` (see `--help`). Runs under `xvfb-run -a ... --no-sandbox`.
- Plugin events load in the real app (the bundled `eventLua.js` works in its sandbox) and appear as the event id used in scene JSON (`"command": "PLUGIN_LUA_SCRIPT"`).
- Event statements land inside the scene function (`void scene_1_start()` in `src/game/scenes/scene_1.c`), wrapped by the `cmnt` comment.
- Variables: ids are remapped to dense `TBCE_Variables[]` indexes by first use; `TBCE_VARCOUNT` (in generated `TBCE_Globals.h`) equals the used count (minimum 2).
- `registerCDefine` adds feature defines to `TBCE_Globals.h`.
- Nested C functions, `ff16`, `_Static_assert` all compile in the real toolchain.
- Plugin C files (verified with `references/CustomCFunction`): `plugins/<name>/engine/src/plugins/*.{c,h}` are copied to `<export>/src/plugins/` and compiled by the normal build (ROM built). Scene files do NOT include the plugin header: `stmtCall("myCFunction")` emits a bare `myCFunction();` and only builds because gcc 13 treats the implicit declaration as a warning. Anything with arguments or a non-int return needs its own prototype emitted by the event (e.g. an `extern` line via `stmtRaw`) or a header the bindings include.
