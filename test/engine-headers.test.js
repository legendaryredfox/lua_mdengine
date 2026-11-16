// Compile transpiled output against the real TBCE headers with the engine's
// own m68k-elf-gcc. Skipped when engine-src/ is not present (proprietary,
// gitignored). TBCE_Globals.h is generated per project, so it is stubbed.
const test = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { transpile } = require("../src/transpile");

const root = path.join(__dirname, "..");
const app = path.join(root, "engine-src/appData");
const gcc = path.join(root, "engine-src/buildTools/linux-x64/mde/bin/m68k-elf-gcc");
const skip = !(fs.existsSync(app) && fs.existsSync(gcc)) && "needs engine-src/";

function setup(globals) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "luamd-eng-"));
  const tree = path.join(dir, "tree");
  fs.cpSync(path.join(app, "engine"), tree, { recursive: true });
  fs.cpSync(path.join(app, "mde/engine"), tree, { recursive: true });
  fs.mkdirSync(path.join(dir, "inc"));
  fs.symlinkSync(tree, path.join(dir, "inc/TBCE"));
  fs.mkdirSync(path.join(dir, "stub"));
  fs.writeFileSync(
    path.join(dir, "stub/TBCE_Globals.h"),
    `typedef struct { int dummy; } TBCE_EngineFields;\n${globals}\n`
  );
  return dir;
}

function compileLua(dir, lua) {
  const r = transpile(lua, { actors: (n) => ({ self: "__self", a1: "__a0" }[n] || null), globals: (n) => ({ v1: "TBCE_Variables[0]", v2: "TBCE_Variables[1]" }[n] || null) });
  assert.deepStrictEqual(r.diagnostics, []);
  const file = path.join(dir, "t.c");
  fs.writeFileSync(
    file,
    `#include "TBCE/TBCE_Inc.h"\nIMPORT_TBCE();\nvoid f(void) {\nTBCE_Actor* __self = 0; TBCE_Actor* __a0 = 0;\n${r.lines.join("\n")}\n}\n`
  );
  const args = [
    "-fsyntax-only",
    "-Werror=implicit-function-declaration",
    `-I${dir}/stub`, `-I${dir}/inc`, `-I${dir}/tree`, `-I${dir}/tree/hal`,
    `-I${dir}/tree/core`, `-I${dir}/tree/modules`, `-I${app}/mde/sdk/inc`,
    file,
  ];
  return spawnSync(gcc, args, { encoding: "utf8" });
}

const lua = `
camera.set_position(10, -4)
camera.set_offset(1, 2)
camera.set_deadzone(0, 0, 32, 16)
camera.set_bounds(0, 0, 320, 224)
camera.set_lerp(4)
camera.shake(true, false, 3)
camera.stop_shake()
camera.stop_follow()
camera.reset()
log(5)`;

test("bindings compile against real headers", { skip }, () => {
  const dir = setup("#define TBCE_NEEDS_CAMERA 1");
  const r = compileLua(dir, lua);
  assert.strictEqual(r.status, 0, r.stderr);
});

test("camera bindings fail loudly without TBCE_NEEDS_CAMERA", { skip }, () => {
  const dir = setup("#define TBCE_VARCOUNT 2");
  const r = compileLua(dir, "camera.reset()");
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /camera\.reset\(\) needs TBCE_NEEDS_CAMERA/);
});

test("palette cycle and scroll wave bindings compile against real headers", { skip }, () => {
  const dir = setup("#define TBCE_NEEDS_PALETTE_CYCLE 1\n#define TBCE_NEEDS_LINE_WAVE 1");
  const r = compileLua(
    dir,
    "palette.cycle_start(0, 0, 2, 4, 3, CYCLE_FORWARD)\npalette.cycle_stop(0)\nscroll.wave_start(PLANE_A, AXIS_VERTICAL, 4, 32, -1, 0, 223)\nscroll.wave_stop(PLANE_A)"
  );
  assert.strictEqual(r.status, 0, r.stderr);
});

test("math bindings compile against real headers", { skip }, () => {
  const dir = setup("#define TBCE_VARCOUNT 2");
  const r = compileLua(dir, "local a = math.abs(-3)\nlocal b = math.min(a, 2)\nlocal c = math.max(a, b)\nv1 = math.clamp(c, 0, 9)");
  assert.strictEqual(r.status, 0, r.stderr);
});

test("trig bindings compile against real headers", { skip }, () => {
  const dir = setup("#define TBCE_VARCOUNT 2");
  const r = compileLua(dir, "v1 = math.sin100(90) + math.cos100(-30)\nv2 = math.atan2_deg(v1, 3)");
  assert.strictEqual(r.status, 0, r.stderr);
});

test("local functions (nested C functions) compile against real headers", { skip }, () => {
  const dir = setup("#define TBCE_VARCOUNT 2");
  const r = compileLua(
    dir,
    "local total = 0\nlocal function add(x) total = total + x end\nlocal function fact(n) if n <= 1 then return 1 end return n * fact(n - 1) end\nadd(fact(4))\nv1 = total"
  );
  assert.strictEqual(r.status, 0, r.stderr);
});

test("fixed point compiles against real headers", { skip }, () => {
  const dir = setup("#define TBCE_VARCOUNT 2");
  const r = compileLua(
    dir,
    "local f = 1.5\nlocal function half(x) return x / 2 end\nlocal g = f * 2.5 + math.abs(-1)\nv1 = math.floor(g) + math.ceil(half(3))"
  );
  assert.strictEqual(r.status, 0, r.stderr);
});

test("user C function directives compile against real headers", { skip }, () => {
  const dir = setup("#define TBCE_VARCOUNT 2");
  const r = compileLua(
    dir,
    "--@c s16 limit(s16 v, s16 max)\n--@c void ping()\n--@c bool near(ff16 d)\nv1 = limit(v2, 5)\nif near(1.5) then ping() end"
  );
  assert.strictEqual(r.status, 0, r.stderr);
});

test("actor bindings compile against real headers", { skip }, () => {
  const dir = setup("#define TBCE_VARCOUNT 2\n#define TBCE_NEEDS_PHYSICS 1");
  const r = compileLua(
    dir,
    [
      "actor.set_position(self, 10, 20)",
      "actor.translate(a1, 3, -4)",
      "v1 = actor.get_x(self) + actor.get_y(a1) + actor.get_velocity_x(self) + actor.get_direction(a1)",
      "actor.set_velocity_x(self, 2)",
      "actor.set_velocity_y(self, -3)",
      "actor.set_direction(self, DIR_LEFT)",
      "actor.show(self)",
      "actor.hide(a1)",
      "actor.set_frame(self, 2)",
      "actor.flip_x(self, true)",
      "actor.flip_y(a1, false)",
    ].join("\n")
  );
  assert.strictEqual(r.status, 0, r.stderr);
});

test("input bindings compile against real headers", { skip }, () => {
  const dir = setup("#define TBCE_VARCOUNT 2");
  const r = compileLua(
    dir,
    "if input.pressed(1, BTN_RIGHT | BTN_LEFT) then v1 = 1 end\nif input.just_pressed(2, BTN_A) or input.just_released(1, BTN_START) then v2 = 2 end"
  );
  assert.strictEqual(r.status, 0, r.stderr);
});

test("math.random compiles against real headers", { skip }, () => {
  const dir = setup("#define TBCE_VARCOUNT 2");
  const r = compileLua(dir, "v1 = math.random(1, 6) + math.random(-3, v2)");
  assert.strictEqual(r.status, 0, r.stderr);
});
