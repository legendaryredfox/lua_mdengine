// End-to-end check against the real MD Engine, headless via xvfb.
//   node tools/e2e.js <script.lua|script.c> [v1=7 a1=<actor id> s1=<scene id> ...] [--plugin <dir> ...] [--project <dir>] [--actor] [--build]
// Copies a test project into a temp dir, links plugin/ as plugins/lua, puts the
// Lua file in the first scene's start script, runs `md-engine export:source`
// and prints the generated scene_start function. With --build it also runs
// `md-engine build` (m68k-elf-gcc) and reports the ROM path.
// Needs: engine/ (Steam copy), xvfb-run, a project at ~/development/games/md_engine/test_platformer.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.join(__dirname, "..");
const args = process.argv.slice(2);
const build = args.includes("--build");
const luaFile = args.find((a, i) => (a.endsWith(".lua") || a.endsWith(".c")) && args[i - 1] !== "--plugin" && args[i - 1] !== "--project");
if (!luaFile) {
  console.error("usage: node tools/e2e.js <script.lua|script.c> [v1=7 ...] [--build]");
  process.exit(2);
}
const extraPlugins = args.flatMap((a, i) => (args[i - 1] === "--plugin" ? [path.resolve(a)] : []));
const vars = Object.fromEntries(args.filter((a) => /^[vas]\d=/.test(a)).map((a) => a.split("=")));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "luamd-e2e-"));
const proj = path.join(tmp, "proj");
const pi = args.indexOf("--project");
const source = pi >= 0 ? path.resolve(args[pi + 1]) : path.join(os.homedir(), "development/games/md_engine/test_platformer");
fs.cpSync(source, proj, { recursive: true });
fs.rmSync(path.join(proj, "plugins"), { recursive: true, force: true });
fs.mkdirSync(path.join(proj, "plugins"));
fs.symlinkSync(path.join(root, "plugin"), path.join(proj, "plugins/lua"));
extraPlugins.forEach((d, i) => fs.symlinkSync(d, path.join(proj, `plugins/extra${i}`)));

const scenePath = path.join(proj, "project/scenes/first_scene/scene.mderes");
const scene = JSON.parse(fs.readFileSync(scenePath, "utf8"));
// --actor puts the script in the player's update script (async callback form).
const event = {
    command: luaFile.endsWith(".c") ? "PLUGIN_C_SCRIPT" : args.includes("--actor") ? "PLUGIN_LUA_SCRIPT_ASYNC" : "PLUGIN_LUA_SCRIPT",
    args: { code: fs.readFileSync(luaFile, "utf8"), ...vars, ...(vars.s1 ? { sceneId: vars.s1 } : {}) },
    id: "11111111-2222-3333-4444-555555555555",
  };
if (args.includes("--actor")) {
  const dir = path.join(proj, "project/scenes/first_scene/actors");
  const file = fs.readdirSync(dir).find((f) => f.endsWith(".mderes"));
  const actorPath = path.join(dir, file);
  const actor = JSON.parse(fs.readFileSync(actorPath, "utf8"));
  actor.onUpdateScript = [event];
  fs.writeFileSync(actorPath, JSON.stringify(actor, null, 2));
  scene.onStartScript = [];
} else {
  scene.onStartScript = [event];
}
fs.writeFileSync(scenePath, JSON.stringify(scene, null, 2));

const engine = path.join(root, "engine/md-engine");
const run = (cmd) =>
  spawnSync("xvfb-run", ["-a", engine, "--no-sandbox", ...cmd], { encoding: "utf8", timeout: 590000 });

const out = path.join(tmp, "out");
const ex = run(["export:source", path.join(proj, "test_platformer.mdep"), out]);
if (!/^OK /m.test(ex.stdout)) {
  console.error(ex.stdout + ex.stderr);
  process.exit(1);
}
const warnings = path.join(out, "warnings.txt");
if (fs.existsSync(warnings)) console.log(fs.readFileSync(warnings, "utf8").split("\n").filter((l) => /lua|Lua|Plugin/.test(l)).join("\n"));
if (args.includes("--actor")) {
  const actors = fs.readFileSync(path.join(out, "src/game/actors/Actors.c"), "utf8");
  console.log(actors.match(/bool actor_0_update[\s\S]*?\n}\n/)[0]);
} else {
  const scenes = fs.readFileSync(path.join(out, "src/game/scenes/scene_1.c"), "utf8");
  console.log(scenes.match(/void scene_1_start\([^)]*\)[\s\S]*?\n}\n/)[0]);
}

if (build) {
  const b = run(["build", out]);
  const text = b.stdout + b.stderr;
  const rom = text.match(/^OK (.*\.bin)$/m);
  if (!rom) {
    console.error(text.split("\n").filter((l) => /error|Error/.test(l)).join("\n") || text);
    process.exit(1);
  }
  console.log("ROM:", rom[1]);
}
console.log("work dir:", tmp);
