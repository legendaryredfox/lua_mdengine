# Publishing

Facts from the official repository (https://github.com/TwoBlackCatsGames/MDEngine-Plugins, read 2026-10-13):

- Layout: `plugins/<Author>/<PluginName>/` with a `plugin.json` inside, plus `repository.json` (only `name`, `shortName`, `author` at the top level) and a `build.js`.
- `build.js` zips every plugin folder to `dist/<id>/plugin.zip` (the `zip` command, rebuilt when a file is newer) and writes `dist/repository.json`: the base file plus one entry per plugin made from its `plugin.json`. `id` (the path under `plugins/`) and `filename` are overwritten by the script, everything else in `plugin.json` is passed through. An optional `images` array lists screenshots copied next to the zip. No validation.
- The README says nothing about how to submit (no contribution guide found). Opening a pull request that adds `plugins/legendaryredfox/LuaScripting/` with the contents of our `plugin/` is the natural route, unverified. Ask the maintainers first.

Local package for sideloading:

```
npm run package     # builds, then dist/lua-mdengine-<version>.zip (plugin.json at the zip root)
```

Unzip it into a project's `plugins/lua/` folder.

Before a release:

- `plugin/plugin.json` `version` (now 0.1.0). There is no `plugin/engine/` folder: it held no C code, and its `engine.json` would warn on every other engine version or edition.
- `npm test` and, with Steam running, the opt-in emulator tests (`test/emulator.test.js`).
- The bundles `plugin/events/*.js` are generated and committed: run `npm run build`.
- Licenses: this project is MIT (plugin.json). luaparse is MIT and is bundled into the two Lua events. Genesis Plus GX (used only by the emulator tests) is non commercial and must not be shipped or vendored.
