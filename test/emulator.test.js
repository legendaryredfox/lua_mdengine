// Opt-in behavior tests: Lua -> real MD Engine export + build -> ROM run in a
// headless Genesis Plus GX core -> read engine variables from 68k RAM.
// Needs: LUAMD_GPGX_CORE=/path/to/genesis_plus_gx_libretro.so (build it from a
// Genesis Plus GX checkout with `make -f Makefile.libretro`; its license is non
// commercial so it is not vendored), engine/, xvfb-run, a running Steam client,
// and the test project from tools/e2e.js. Slow (about 30 s per case).
const test = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const root = path.join(__dirname, "..");
const core = process.env.LUAMD_GPGX_CORE;
const steam = spawnSync("pgrep", ["-x", "steam"]).status === 0;
const skip =
  (!core || !fs.existsSync(core) ? "set LUAMD_GPGX_CORE to a built Genesis Plus GX libretro core" : false) ||
  (!fs.existsSync(path.join(root, "engine/md-engine")) ? "needs engine/" : false) ||
  (!steam ? "needs a running Steam client" : false);

let runner;
function harness() {
  if (!runner) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "luamd-emu-"));
    runner = path.join(dir, "run_rom");
    const cc = spawnSync("gcc", ["-O1", "-o", runner, path.join(root, "tools/emu/run_rom.c"), "-ldl"], { encoding: "utf8" });
    assert.strictEqual(cc.status, 0, cc.stderr);
  }
  return runner;
}

// Builds a ROM for `lua` (variables v1, v2 -> editor variables 7 and 12),
// returns a function that runs it N frames and reads the two variables.
function build(lua, { actor = false, hold = 0, holdFrom = 0 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "luamd-emu-"));
  const file = path.join(dir, "t.lua");
  // The build numbers variables by first use: reference v1 then v2 up front so
  // they are TBCE_Variables[0] and [1].
  // TBCE_Variables[0..1] belong to the engine's startup logo scene, so burn
  // those two slots on v3/v4 and put v1/v2 at [2] and [3].
  fs.writeFileSync(file, `v3 = v3\nv4 = v4\nv1 = v1\nv2 = v2\n${lua}`);
  const args = [path.join(root, "tools/e2e.js"), file, "v1=7", "v2=12", "v3=3", "v4=4", "--build"];
  if (actor) args.push("--actor");
  const r = spawnSync("node", args, { encoding: "utf8", timeout: 600000 });
  const rom = /^ROM: (.*)$/m.exec(r.stdout);
  assert.ok(rom, r.stdout + r.stderr);
  const sym = fs.readFileSync(path.join(path.dirname(rom[1]), "symbol.txt"), "utf8");
  const base = parseInt(/^\w*?([0-9a-f]{6}) \w TBCE_Variables$/m.exec(sym)[1], 16);
  return (frames) => {
    const out = spawnSync(
      harness(),
      [core, rom[1], String(frames), (base + 4).toString(16), (base + 6).toString(16)],
      { encoding: "utf8", env: { ...process.env, RUN_ROM_HOLD: String(hold), RUN_ROM_HOLD_FROM: String(holdFrom) } }
    );
    assert.strictEqual(out.status, 0, out.stderr);
    const vals = out.stdout.trim().split("\n").map(Number);
    if (process.env.LUAMD_DEBUG) console.log("frames", frames, "->", vals, rom[1]);
    return vals;
  };
}

// The engine's startup logo scene runs first (about 100 frames; scripts of the
// first scene start after it). Read after that.
const SETTLED = 400;

test("emulator: arithmetic, loops, functions, fixed point", { skip, timeout: 700000 }, () => {
  const run = build(`
local function fact(n)
  if n <= 1 then return 1 end
  return n * fact(n - 1)
end
local s = 0
for i = 1, 10 do s = s + i end
v1 = s + fact(5)
local f = 1.5 * 2.5
v2 = math.floor(f * 4)`);
  assert.deepStrictEqual(run(SETTLED), [55 + 120, 15]);
});

test("emulator: recursion stack, shifts, zero divisor, int vs fixed point", { skip, timeout: 700000 }, () => {
  const run = build(`
local function fib(n)
  if n < 2 then return n end
  return fib(n - 1) + fib(n - 2)
end
local function d(n)
  if n == 0 then return 0 end
  return 1 + d(n - 1)
end
local x = -1000
local back = -1
v1 = fib(10) + d(100) + (12 << back) + ((x >> 20) & 4095)
local z = v1 - v1
local a = 7
v2 = 1000 + a // z + a % z + math.floor(a / z)
local big = 200
if big > 0.5 then v2 = v2 + 10000 end`);
  // fib 55, d stops at the stack (33), 12 << -1 is 6, the logical shift
  // keeps ones (4095). A zero divisor does not trap: 0, 0, saturated 127.
  assert.deepStrictEqual(run(SETTLED), [55 + 33 + 6 + 4095, 1000 + 127 + 10000]);
});

test("emulator: wait inside if keeps the callback suspended, then resumes", { skip, timeout: 700000 }, () => {
  const run = build(
    `if v2 == 0 then
  v1 = 1
  wait(900)
  v1 = 2
  v2 = 1
end`,
    { actor: true }
  );
  assert.deepStrictEqual(run(SETTLED), [1, 0]); // still waiting
  assert.deepStrictEqual(run(1800), [2, 1]); // 900 frames later
});

test("emulator: loop with waits and actor access", { skip, timeout: 700000 }, () => {
  const run = build(
    `if v2 == 0 then
  actor.set_position(self, 33, 44)
  for i = 1, 3 do
    v1 = v1 + i
    wait(20)
  end
  v2 = actor.get_x(self) + actor.get_y(self)
end`,
    { actor: true }
  );
  assert.deepStrictEqual(run(SETTLED + 300), [6, 77]);
});

test("emulator: input.pressed sees held buttons", { skip, timeout: 700000 }, () => {
  const lua = `if input.pressed(1, BTN_RIGHT) then v1 = 1 else v1 = 2 end
if input.pressed(1, BTN_LEFT) then v2 = 1 else v2 = 2 end`;
  const idle = build(lua, { actor: true });
  assert.deepStrictEqual(idle(SETTLED), [2, 2]);
  const right = build(lua, { actor: true, hold: 1 << 7 }); // libretro RIGHT
  assert.deepStrictEqual(right(SETTLED), [1, 2]);
});

test("emulator: math.random stays inside its range and varies", { skip, timeout: 700000 }, () => {
  const run = build(
    `v1 = math.random(5, 9)
if v1 == 5 then v2 = v2 + 1 end`,
    { actor: true }
  );
  const seen = new Set();
  for (const frames of [400, 411, 423, 437, 451, 468, 480, 495]) {
    const [v1] = run(frames);
    assert.ok(v1 >= 5 && v1 <= 9, `random gave ${v1}`);
    seen.add(v1);
  }
  assert.ok(seen.size > 1, "random never changed");
});

test("emulator: wait_seconds lasts about that many seconds", { skip, timeout: 700000 }, () => {
  const run = build(
    `if v2 == 0 then
  v1 = 1
  wait_seconds(10)
  v1 = 2
  v2 = 1
end`,
    { actor: true }
  );
  assert.deepStrictEqual(run(SETTLED), [1, 0]); // 10 s is about 600 frames, started near frame 100
  assert.deepStrictEqual(run(1000), [2, 1]);
});

test("emulator: actor.move_to blocks until the actor arrives", { skip, timeout: 700000 }, () => {
  const run = build(
    `if v2 == 0 then
  actor.move_to(self, 100, 60, 2)
  v1 = actor.get_x(self)
  v2 = actor.get_y(self)
end`,
    { actor: true }
  );
  assert.deepStrictEqual(run(2500), [100, 60]);
});

// Regression for a trap: passing an engine variable to an engine helper (wait,
// move_to) is unsafe, because the engine's own optimizer caches the variable in
// a local (`const s16 __cse0`) at the first helper use and cannot see our raw
// writes in between. Hence wait/move_to/scene.change_at only take literals.
test("emulator: literal wait then move_to after raw variable writes", { skip, timeout: 700000 }, () => {
  const run = build(
    `if v2 == 0 then
  v1 = 20
  wait(20)
  v1 = 100
  v2 = 40
  actor.move_to(self, 100, 40, 2)
  v1 = actor.get_x(self)
  v2 = actor.get_y(self)
end`,
    { actor: true }
  );
  assert.deepStrictEqual(run(1500), [100, 40]);
});

test("emulator: timed camera shake and scroll block the script", { skip, timeout: 700000 }, () => {
  const run = build(
    `if v2 == 0 then
  v1 = 1
  camera.shake_for(600, 3, true, true)
  v1 = 2
  camera.scroll_to(60, 40, 1)
  v1 = 3
  v2 = 1
end`,
    { actor: true }
  );
  assert.deepStrictEqual(run(SETTLED), [1, 0]); // still shaking (600 frames)
  assert.deepStrictEqual(run(3000), [3, 1]); // shake over, scroll done
});

test("emulator: on_input and on_timer handlers run as their own scripts", { skip, timeout: 700000 }, () => {
  const lua = `if v2 == 0 then
  v2 = 1
  on_timer(1, 120, function()
    v1 = v1 + 1
  end)
  on_input(1, BTN_RIGHT, function()
    v2 = v2 + 100
    wait(10)
  end)
end`;
  const idle = build(lua, { actor: true });
  const [timerCount, flag] = idle(1200);
  assert.ok(timerCount >= 1, `timer handler never ran (v1=${timerCount})`);
  assert.strictEqual(flag, 1); // no button held: input handler never ran
  const held = build(lua, { actor: true, hold: 1 << 7, holdFrom: 300 });
  const [, afterInput] = held(SETTLED + 100);
  assert.ok(afterInput >= 101, `input handler did not run (v2=${afterInput})`);
});
