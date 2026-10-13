# Resources on this machine and on the web

## Local, useful now

| Path | What | Use |
|------|------|-----|
| `~/.pulsar/packages/linter-luaparse/node_modules/luaparse/` | luaparse 0.2.1, MIT, pure JS Lua parser | candidate parser to vendor. A newer one is available from npm. |
| `~/.pulsar/packages/autocomplete-lua/node_modules/dapetcu21-luaparse/` | fork of luaparse | alternative |
| `~/development/foxdecompiles/toolchain/sgdk/bin/m68k-elf-gcc` (13.2) | standalone SGDK toolchain, same version as MD Engine | compile generated C outside the app |
| `~/development/foxdecompiles/examples/sgdk-hello` | minimal SGDK project | build smoke test |
| `~/development/foxdecompiles/references/{SGDK,Genesis-Plus-GX}` | SGDK source, accurate emulator | API reference, ROM checks |
| `~/development/foxdecompiles/docs/REFERENCIAS.md` | notes on MD references and licences | many clones there are PolyForm NC or AGPL: read, do not copy |
| `/usr/bin/lua5.4`, `/usr/local/bin/lua`, `luajit`, `luarocks` | real Lua | reference semantics: run the same Lua and compare with the transpiled C |
| `~/lua-5.4.7`, `~/development/lua-5.5.0` | Lua sources | semantics, `lparser.c` for grammar |
| `~/.vscode/extensions/sumneko.lua-*` and `~/.pulsar/packages/language-lua` | Lua grammars | possible source for a Lua highlighter in the code field |
| `~/development/games/md_engine/{yay,nay,test_platformer}`, `~/Documents/Untitled` | MD Engine projects (all `plugins/` empty, never built as far as found) | test beds |
| `~/.config/MD Engine/` | app config, `plugins/` (global, empty), `Settings` (recent projects) | |

| `~/development/foxdecompiles/references/Genesis-Plus-GX` | Genesis Plus GX source | build the libretro core out of tree to run ROMs headless (see ROADMAP, `test/emulator.test.js`) |
| `/usr/games/blastem`, `/usr/bin/retroarch`, `mednafen` | installed emulators | manual play; not scriptable headless here |

## Not useful here

`LOVE-WrapLua`, `onelua_vita`, `raylib-lua-bindings*` (they embed Lua, not transpile), `romhacks`, `hardware`, `~/games/genesis` (ROM collection, only for emulator testing).

## Gaps

- No MD Engine build output found anywhere. Need one build to see generated C.
- Only one official plugin example (`CustomCFunction`).
- Main process and build worker are V8 bytecode: the helper implementations are not readable.

## Web

- Plugins repository: https://github.com/TwoBlackCatsGames/MDEngine-Plugins (`plugins/TwoBlackCats/CustomCFunction`)
- Bug tracker: https://github.com/TwoBlackCatsGames/MDEngine-BugTracker
- Homepage: https://www.mdengine.dev
- Upstream GB Studio: https://github.com/chrismaltby/gb-studio, plugin docs https://gbstudio.dev/docs/extending-gbstudio/plugins (event sources in `src/lib/events`)
- luaparse: https://github.com/fstirlitz/luaparse
- SGDK: https://github.com/Stephane-D/SGDK
