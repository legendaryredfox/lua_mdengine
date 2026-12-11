# Plugin format (what we know)

Source of truth: `references/CustomCFunction/` (copy of the official sample from https://github.com/TwoBlackCatsGames/MDEngine-Plugins) and the stock events in `engine-src/src/lib/events/`.

## Folder layout

```
<project>/plugins/<pluginName>/
  plugin.json
  events/
    eventSomething.js          # file name MUST start with "event"
  engine/                      # optional C code, mirrors an ejected engine
    engine.json                # {"version": "x.y.z"}
    src/plugins/plugin.c
    src/plugins/plugin.h
```

Our plugin: `plugin/` (symlink or copy it to `<project>/plugins/lua/`).

## plugin.json

```json
{
  "type": "eventsPlugin",
  "name": "Custom C Function",
  "author": "TwoBlackCats",
  "url": "https://github.com/...",
  "description": "...",
  "license": "MIT",
  "version": "1.0.1",
  "mdeVersion": ">=0.0.0"
}
```

## Event module

```js
const id = "PLUGIN_CUSTOM_C_FUNCTION";   // unique id
const groups = ["EVENT_GROUP_PLUGINS"];  // menu group
const name = "Call myCFunction";          // plugin events use name instead of l10n keys
const fields = [ { label: "..." } ];      // UI fields

const compile = (input, helpers) => {
  const { cmnt, startLine, endLine, emitStmt, stmtCall } = helpers;
  cmnt("Custom Plugin Call");
  startLine();
  emitStmt(stmtCall("myCFunction"));
  endLine();
};

module.exports = { id, name, groups, fields, compile };
```

Stock events use `l10n(...)` from `../helpers/l10n`. Plugins in the wild use plain strings.

### Field types seen

`group`, `value` (script value with units), `slider`, `code` (with `codeLanguage`), plus the usual GB Studio kinds (actor, sprite, variable, select, checkbox, text). See `engine-src/src/lib/events/eventWait.js` (value/group/units/conditions) and `eventInlineC.js` (code).

### Emission helpers

| Helper | Use | Evidence |
|--------|-----|----------|
| `cmnt(text)` | emit a comment | sample plugin |
| `startLine()` / `endLine(flag?)` | bracket one statement group; `eventInlineC` calls `endLine(true)` | sample plugin, `eventInlineC.js` |
| `emitStmt(stmt)` | emit one statement | both |
| `stmtCall(fnName, ...args?)` | build a C call statement | sample plugin (args form unverified) |
| `stmtRaw(line)` | build a raw C line | `eventInlineC.js` |
| `warnings(msg)` | compiler warning, does not block | `eventInlineC.js` |

Everything else (`wait`, `lit`, `variableMath`, ...) is a high level helper whose signature must be read from a stock event call site. Before using one, grep `engine-src/src/lib/events/` for it.

## C side of a plugin

```c
#include "plugin.h"
#include "TBCE/TBCE_Inc.h"

IMPORT_TBCE();   // import engine state

void myCFunction() { TBCE_Log("myCFunction"); }
```

Files under `engine/src/plugins/` are compiled by `makefile.gen` (`src/**/*.c`). Merge behavior is unverified until a build is inspected.

## Testing a plugin

1. `ln -s ~/development/cross_platform_apps/lua_mdengine/plugin <project>/plugins/lua`
2. Open the project in MD Engine, add event, group "Plugins".
3. Build; inspect generated C and the compiler output.

Candidate projects: `~/development/games/md_engine/{yay,nay,test_platformer}`, `~/Documents/Untitled`.

## Verified helper facts (2026-10-13, from a probe event and real exports)

| Helper | Behavior |
|--------|----------|
| `variableAccess(id)` | returns the C lvalue for an editor variable id, e.g. `TBCE_Variables[1]`; registers the variable so the build allocates an index |
| `variableAccessExpr(id)` / `variableRefExpr(id)` | expression-tree forms (`{kind:"varRef", scope:"heap", index:{...}}`), not strings |
| `registerCDefine(name)` / `hadCDefine(name)` | `registerCDefine("NEEDS_CAMERA")` writes `#define TBCE_NEEDS_CAMERA 1` into `TBCE_Globals.h` |
| others seen via `Object.keys(helpers)` | `registerVariableUsage`, `registerNotification`, `registerSubScript`, `compileScriptValue`, `getSymbolFromId`, `warnings`, ... (the full list is long) |

## Headless build (xvfb)

```
xvfb-run -a engine/md-engine --no-sandbox export:source <project.mdep> <outDir>   # editable C project
xvfb-run -a engine/md-engine --no-sandbox build <outDir>                          # ROM in <outDir>/build/rom/*.bin
node tools/e2e.js script.lua v1=7 --build                                           # whole loop with a Lua file
```

The engine needs a running Steam client even headless (without it: "MD Engine couldn't reach Steam", no export). Start Steam first.

`engine/engine.json` `version` should equal the engine version (1.1.1) or the export warns that the plugin is for an older engine.

## Platform capabilities (probed on 1.1.1, 2026-12-11)

Stock events carry `requiresCapability`; using one the console lacks stops the export ("is hidden for mde and cannot compile for this target"). A plugin cannot use this yet:

- `requiresCapability` on a plugin event is ignored: an event asking for `mode7` exports for the Mega Drive without complaint. On a plugin field it does not change `input`.
- `helpers` exposes no capability list. `scriptEventHandlers` includes the unsupported events, `hasCommand()` returned true for any name, and `compileEvents()` does not check.
- `compileScript()` throws, but its arguments are not known and a failed call drops statements already emitted. Do not use it as a probe.

So `palette.*` and `scroll.*` cannot warn early. On a console without them the C build fails on the missing function.
