// Package plugin/ as dist/lua-mdengine-<version>.zip, the same shape the
// official repository (MDEngine-Plugins) publishes: the plugin folder zipped,
// plugin.json at the zip root. Needs the system `zip` command.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.join(__dirname, "..");
const plugin = path.join(root, "plugin");
const manifest = JSON.parse(fs.readFileSync(path.join(plugin, "plugin.json"), "utf8"));
const engine = JSON.parse(fs.readFileSync(path.join(plugin, "engine/engine.json"), "utf8"));

for (const required of ["type", "name", "author", "version", "description"]) {
  if (!manifest[required]) {
    console.error(`plugin.json is missing "${required}"`);
    process.exit(1);
  }
}
for (const file of ["eventLua.js", "eventLuaAsync.js", "eventC.js"]) {
  if (!fs.existsSync(path.join(plugin, "events", file))) {
    console.error(`plugin/events/${file} is missing: run npm run build`);
    process.exit(1);
  }
}

const dist = path.join(root, "dist");
fs.mkdirSync(dist, { recursive: true });
const out = path.join(dist, `lua-mdengine-${manifest.version}.zip`);
fs.rmSync(out, { force: true });
const r = spawnSync("zip", ["-r", "-X", out, "."], { cwd: plugin, encoding: "utf8" });
if (r.status !== 0) {
  console.error(r.stderr || r.error);
  process.exit(1);
}
console.log(`${out} (plugin ${manifest.version}, engine ${engine.version})`);
