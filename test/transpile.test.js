const test = require("node:test");
const assert = require("node:assert");
const { transpile } = require("../src/transpile");

const ok = (lua) => {
  const r = transpile(lua);
  assert.deepStrictEqual(r.diagnostics, []);
  return r.lines;
};
const fails = (lua, re) => {
  const r = transpile(lua);
  assert.deepStrictEqual(r.lines, []);
  assert.ok(r.diagnostics.some((d) => d.severity === "error" && re.test(d.message)), JSON.stringify(r.diagnostics));
  return r;
};

test("local and arithmetic", () => {
  assert.deepStrictEqual(ok("local a = 1\nlocal b = a + 2"), [
    "s16 a_1 = 1;",
    "s16 b_2 = (s16)((s32)a_1 + 2);",
  ]);
});

test("if / elseif / else", () => {
  assert.deepStrictEqual(
    ok("local x = 3\nif x < 1 then x = 1 elseif x > 5 then x = 5 else x = 0 end"),
    [
      "s16 x_1 = 3;",
      "if (x_1 < 1) {",
      "  x_1 = 1;",
      "}",
      "else if (x_1 > 5) {",
      "  x_1 = 5;",
      "}",
      "else {",
      "  x_1 = 0;",
      "}",
    ]
  );
});

test("while with break", () => {
  assert.deepStrictEqual(ok("local i = 0\nwhile true do i = i + 1 if i == 3 then break end end").slice(0, 3), [
    "s16 i_1 = 0;",
    "while (1) {",
    "  i_1 = (s16)((s32)i_1 + 1);",
  ]);
});

test("numeric for copies loop variable", () => {
  assert.deepStrictEqual(ok("for i = 1, 3 do log(i) end"), [
    "for (s32 i1 = 1, lim1 = 3; i1 <= lim1; i1 += 1) {",
    "  s16 i_2 = (s16)i1;",
    '  TBCE_LogParam("%d", i_2);',
    "}",
  ]);
});

test("negative step", () => {
  assert.ok(ok("for i = 3, 1, -1 do end")[0].includes("i1 >= lim1; i1 += -1"));
});

test("shadowing in same scope gets unique C names", () => {
  assert.deepStrictEqual(ok("local x = 1\nlocal x = x + 1"), [
    "s16 x_1 = 1;",
    "s16 x_2 = (s16)((s32)x_1 + 1);",
  ]);
});

test("errors: condition must be bool", () => {
  fails("local x = 1\nif x then end", /condition must be boolean/);
});
test("errors: fixed point out of range", () => fails("local x = 200.5", /fixed point value out of range/));
test("errors: out of range", () => fails("local x = 40000", /16 bits/));
test("errors: unknown function", () => fails("foo()", /unknown function 'foo'/));
test("errors: unknown variable", () => fails("x = 1", /unknown variable/));
test("errors: type mismatch", () => fails("local x = 1\nx = true", /type mismatch/));
test("errors: string", () => fails('local s = "a"', /unsupported expression: StringLiteral/));
test("errors: syntax error has line", () => {
  const r = transpile("local x =\n\n+");
  assert.strictEqual(r.diagnostics[0].severity, "error");
  assert.ok(r.diagnostics[0].line >= 1);
});
test("errors: bad arg count", () => fails("log(1, 2)", /takes 1 argument/));
test("errors: no partial output", () => {
  const r = transpile("local a = 1\nlocal b = 40000");
  assert.deepStrictEqual(r.lines, []);
});

test("camera bindings", () => {
  assert.deepStrictEqual(ok("camera.set_position(10, -4)\ncamera.shake(true, false, 3)\ncamera.stop_shake()"), [
    "#ifndef TBCE_NEEDS_CAMERA",
    '#error "camera.set_position() needs TBCE_NEEDS_CAMERA; enable that engine feature in the project"',
    "#endif",
    "TBCE_CameraSetPosition(10, -4);",
    "#ifndef TBCE_NEEDS_CAMERA",
    '#error "camera.shake() needs TBCE_NEEDS_CAMERA; enable that engine feature in the project"',
    "#endif",
    "TBCE_CameraShake(1, 0, 3);",
    "#ifndef TBCE_NEEDS_CAMERA",
    '#error "camera.stop_shake() needs TBCE_NEEDS_CAMERA; enable that engine feature in the project"',
    "#endif",
    "TBCE_CameraStopShake();",
  ]);
});
test("camera bindings reject wrong types", () => {
  fails("camera.shake(1, 0, 3)", /argument 1 must be bool/);
  fails("camera.stop_shake(1)", /takes 0 argument/);
});

test("negative literal folding and range", () => {
  assert.deepStrictEqual(ok("local a = -32768"), ["s16 a_1 = -32768;"]);
  fails("local a = -32769", /16 bits/);
});

const globals = (name) => ({ v1: "TBCE_Variables[4]", v2: "TBCE_Variables[0]" }[name] || null);

test("engine variables by name", () => {
  const r = transpile("v1 = v2 + 2\nif v1 > 5 then v2 = 0 end", { globals });
  assert.deepStrictEqual(r.diagnostics, []);
  assert.deepStrictEqual(r.lines, [
    "TBCE_Variables[4] = (s16)((s32)TBCE_Variables[0] + 2);",
    "if (TBCE_Variables[4] > 5) {",
    "  TBCE_Variables[0] = 0;",
    "}",
  ]);
});

test("engine variable errors", () => {
  const bad = (lua, re) => {
    const r = transpile(lua, { globals });
    assert.deepStrictEqual(r.lines, []);
    assert.ok(r.diagnostics.some((d) => re.test(d.message)), JSON.stringify(r.diagnostics));
  };
  bad("v1 = true", /engine variable 'v1' holds integers/);
  bad("v3 = 1", /unknown variable 'v3'/);
  bad("local t = 1\nlocal x = t[1]", /tables and indexing are not supported/);
  bad("local v1 = true\nv1 = 1", /type mismatch/);
});

test("multiple assignment goes through temporaries", () => {
  const lines = ok("local a = 1\nlocal b = 2\na, b = b, a");
  assert.deepStrictEqual(lines.slice(2), ["{", "  s16 t3 = b_2;", "  s16 t4 = a_1;", "  a_1 = t3;", "  b_2 = t4;", "}"]);
  fails("local a = 1\na, a = 1", /one value per target/);
  fails("local a = 1\nlocal b = true\na, b = b, a", /type mismatch/);
});

test("repeat until sees body locals", () => {
  assert.deepStrictEqual(ok("local n = 0\nrepeat local k = n n = n + 1 until k > 2"), [
    "s16 n_1 = 0;",
    "do {",
    "  s16 k_2 = n_1;",
    "  n_1 = (s16)((s32)n_1 + 1);",
    "  if (k_2 > 2) break;",
    "} while (1);",
  ]);
  fails("repeat local k = 1 until k", /condition must be boolean/);
});

test("math bindings", () => {
  assert.deepStrictEqual(ok("local x = math.clamp(math.abs(-3), 0, 2)"), [
    "s16 _t1;",
    "s16 x_1 = (_t1 = (s16)TBCE_Abs(-3), (s16)TBCE_Clamp(_t1, 0, 2));",
  ]);
  fails("local x = math.min(1)", /takes 2 argument/);
  fails("local x = math.abs(true)", /must be a number/);
});

test("trig bindings", () => {
  assert.deepStrictEqual(ok("local s = math.sin100(90)\nlocal a = math.atan2_deg(s, -1)"), [
    "s16 s_1 = TBCE_Sin(90);",
    "s16 a_2 = TBCE_Atan2(s_1, -1);",
  ]);
});

test("local functions", () => {
  assert.deepStrictEqual(ok("local function inc(x) return x + 1 end\nlocal y = inc(2)"), [
    "s16 _t1;",
    "{",
    "  s16 x_2 = 2;",
    "  _t1 = (s16)((s32)x_2 + 1);",
    "}",
    "s16 y_3 = _t1;",
  ]);
  assert.deepStrictEqual(ok("local function f() log(1) end\nf()"), [
    "{",
    "  TBCE_LogParam(\"%d\", 1);",
    "}",
  ]);
});

test("function errors", () => {
  fails("function f() end", /only 'local function/);
  fails("return 1", /only supported inside a function/);
  fails("local function f(x) if x > 0 then return 1 end end", /last statement must be a return/);
  fails("local function f(x) if x > 0 then return 1 end return true end", /returns int elsewhere/);
  fails("local function f(x) return f(x) end", /recursive call/);
  fails("local function f() end\nlocal y = f()", /returns no value/);
  fails("local function f(x) end\nf(true)", /must be int/);
  fails("local function f(x) end\nf(1, 2)", /takes 1 argument/);
  fails("local function f() end\nlocal y = f", /functions are not values/);
});

test("fixed point", () => {
  assert.deepStrictEqual(ok("local f = 1.5\nlocal g = f * 2.5 + 1\nf = 3\nlocal h = -0.5"), [
    "s16 f_1 = 384;",
    "s16 g_2 = (s16)((s32)(s16)(((s32)f_1 * 640) >> 8) + 256);",
    "f_1 = 768;",
    "s16 h_3 = -128;",
  ]);
  assert.deepStrictEqual(ok("local a = 7\nlocal q = a / 2"), [
    "s16 a_1 = 7;",
    "s16 q_2 = (s16)((s32)a_1 * 256 / 2);",
  ]);
  fails("local f = 1.5\nlocal i = f // 2", /needs integers/);

  fails("local i = 1\ni = 1.5", /type mismatch/);
  fails("local f = 1.5\nif f then end", /condition must be boolean/);
});

test("palette cycle and scroll wave bindings (engine 1.1.0+)", () => {
  assert.deepStrictEqual(ok("palette.cycle_start(0, 0, 2, 4, 3, CYCLE_PINGPONG)\npalette.cycle_stop(0)"), [
    "#ifndef TBCE_NEEDS_PALETTE_CYCLE",
    '#error "palette.cycle_start() needs TBCE_NEEDS_PALETTE_CYCLE; enable that engine feature in the project"',
    "#endif",
    "TBCE_PaletteCycleStart(0, 0, 2, 4, 3, TBCE_PALETTE_CYCLE_PINGPONG);",
    "#ifndef TBCE_NEEDS_PALETTE_CYCLE",
    '#error "palette.cycle_stop() needs TBCE_NEEDS_PALETTE_CYCLE; enable that engine feature in the project"',
    "#endif",
    "TBCE_PaletteCycleStop(0);",
  ]);
  const r = transpile("scroll.wave_start(PLANE_B, AXIS_HORIZONTAL, 4, 48, 1, 0, 223)\nscroll.wave_stop(PLANE_B)");
  assert.deepStrictEqual(r.diagnostics, []);
  assert.deepStrictEqual(r.requires, ["TBCE_NEEDS_LINE_WAVE"]);
  assert.ok(r.lines.includes("TBCE_LineWaveStart(BG_B, 0, 4, 48, 1, 0, 223);"));
  assert.ok(r.lines.includes("TBCE_LineWaveStop(BG_B);"));
  fails("palette.cycle_start(0, 0, 2)", /argument/i);
});

test("transpile reports required engine modules", () => {
  assert.deepStrictEqual(transpile("camera.reset()\ncamera.stop_shake()").requires, ["TBCE_NEEDS_CAMERA"]);
  assert.deepStrictEqual(transpile("log(1)").requires, []);
});

test("user C function directives", () => {
  assert.deepStrictEqual(
    ok("--@c s16 limit(s16 v, s16 max)\n--@c void ping();\n--@c bool near(ff16 d)\nlocal x = limit(9, 5)\nping()\nif near(2) then ping() end\nping()"),
    [
      "extern s16 limit(s16, s16);",
      "extern void ping(void);",
      "extern bool near(ff16);",
      "s16 x_1 = limit(9, 5);",
      "ping();",
      "if (near(512)) {",
      "  ping();",
      "}",
      "ping();",
    ]
  );
  // prototype only for functions actually called
  assert.deepStrictEqual(ok("--@c void unused()\nlog(1)"), ['TBCE_LogParam("%d", 1);']);
});

test("user C function directive errors", () => {
  fails("--@c char f(s16 a)\nlog(1)", /unsupported return type 'char'/);
  fails("--@c void f(char a)\nlog(1)", /unsupported parameter/);
  fails("--@c void f(\nlog(1)", /bad C declaration/);
  fails("--@c void f()\n--@c void f()\nlog(1)", /declared twice/);
  fails("--@c void log()\nlog(1)", /already a built-in binding/);
  fails("--@c void f(s16 a)\nf(true)", /must be int/);
  fails("--@c void f(s16 a)\nf()", /takes 1 argument/);
});

test("wait becomes a marker line and locals become static", () => {
  const r = transpile("local function f(x) return x + 1 end\nlocal n = f(1)\nwait(10)\nn = n + 1\nwait(2)");
  assert.deepStrictEqual(r.diagnostics, []);
  assert.strictEqual(r.waits, 2);
  assert.deepStrictEqual(r.lines, [
    "s16 _t1;",
    "{",
    "  s16 x_2 = 1;",
    "  _t1 = (s16)((s32)x_2 + 1);",
    "}",
    "static s16 n_3;",
    "n_3 = _t1;",
    "//@wait 10",
    "n_3 = (s16)((s32)n_3 + 1);",
    "//@wait 2",
  ]);
});

test("wait inside loops and ifs", () => {
  const r = transpile("local t = 0\nwhile true do\n  t = t + 1\n  if t > 2 then wait(5) end\nend\nfor i = 1, 3 do wait(1) end");
  assert.deepStrictEqual(r.diagnostics, []);
  assert.strictEqual(r.waits, 2);
  assert.deepStrictEqual(r.lines, [
    "static s16 t_1;",
    "t_1 = 0;",
    "while (1) {",
    "  t_1 = (s16)((s32)t_1 + 1);",
    "  if (t_1 > 2) {",
    "    //@wait 5",
    "  }",
    "}",
    "{",
    "  static s32 i2; static s32 lim2;",
    "  i2 = 1; lim2 = 3;",
    "  for (; i2 <= lim2; i2 += 1) {",
    "    static s16 i_3;",
    "    i_3 = (s16)i2;",
    "    //@wait 1",
    "  }",
    "}",
  ]);
});

test("loops without wait keep automatic counters even in suspending scripts", () => {
  const r = transpile("wait(1)\nfor i = 1, 2 do end");
  assert.ok(r.lines.some((l) => l.startsWith("for (s32 i")));
});

test("scripts without wait have no static locals", () => {
  const r = transpile("local n = 1");
  assert.deepStrictEqual(r.lines, ["s16 n_1 = 1;"]);
  assert.strictEqual(r.waits, 0);
});

test("wait errors", () => {
  fails("local function f() wait(3) end\nf()", /cannot be used inside a function/);
  fails("local n = 1\nwait(n)", /integer literal/);
  fails("wait(1.5)", /integer literal/);
  fails("wait(4000)", /integer literal/);
  fails("wait()", /integer literal/);
});
const actors = (n) => ({ self: "__self", a1: "__a0" }[n] || null);

test("actor bindings", () => {
  const r = transpile(
    "actor.set_position(self, 10, 20)\nlocal x = actor.get_x(a1)\nactor.translate(self, x, -4)\nactor.set_direction(self, DIR_LEFT)\nactor.flip_x(a1, true)",
    { actors }
  );
  assert.deepStrictEqual(r.diagnostics, []);
  assert.deepStrictEqual(r.lines, [
    "TBCE_ActorTeleportXY(__self, 10, 20);",
    "s16 x_1 = (s16)TBCE_ActorGetX(__a0);",
    "TBCE_ActorSetRelativeX(__self, x_1); TBCE_ActorSetRelativeY(__self, -4);",
    "TBCE_ActorSetDirection(__self, DIR_LEFT);",
    "TBCE_ActorFlipX(__a0, 1);",
  ]);
});

test("actor handle errors", () => {
  const bad = (lua, re) => {
    const r = transpile(lua, { actors });
    assert.deepStrictEqual(r.lines, []);
    assert.ok(r.diagnostics.some((d) => re.test(d.message)), JSON.stringify(r.diagnostics));
  };
  bad("local a = self", /actors cannot be stored/);
  bad("actor.hide(1)", /argument 1 must be actor, got int/);
  bad("actor.hide()", /takes 1 argument/);
  bad("local x = self + 1", /expected int, got actor/);
  bad("actor.hide(a2)", /unknown variable 'a2'/);
  bad("self = 1", /unknown variable|can only assign/);
});

test("requires is reported for calls used as expressions", () => {
  const r = transpile("local v = actor.get_velocity_x(self)", { actors });
  assert.deepStrictEqual(r.requires, ["TBCE_NEEDS_PHYSICS"]);
});

const scenes = (n) => n === "s1";

test("scene bindings become call markers", () => {
  const r = transpile("scene.change(s1)\nscene.change_at(s1, 5, -6, DIR_LEFT)\nscene.restart()", { scenes });
  assert.deepStrictEqual(r.diagnostics, []);
  assert.deepStrictEqual(r.lines, [
    '//@call {"fn":"sceneSwitch","scene":"s1"}',
    '//@call {"fn":"sceneSwitch","scene":"s1","x":5,"y":-6,"dir":"left"}',
    '//@call {"fn":"sceneRestart"}',
  ]);
});

test("scene binding errors", () => {
  const bad = (lua, re) => {
    const r = transpile(lua, { scenes });
    assert.deepStrictEqual(r.lines, []);
    assert.ok(r.diagnostics.some((d) => re.test(d.message)), JSON.stringify(r.diagnostics));
  };
  bad("scene.change(1)", /must be a scene/);
  bad("scene.change(s3)", /unknown variable 's3'/);
  bad("local n = 1\nscene.change_at(s1, n, 0, DIR_UP)", /x must be an integer literal/);
  bad("scene.change_at(s1, 0, 0, 3)", /direction must be DIR_UP/);
  bad("scene.restart(1)", /takes no arguments/);
  bad("local s = s1", /scenes cannot be stored/);
  bad("local x = scene.restart()", /returns no value/);
});

test("input bindings", () => {
  assert.deepStrictEqual(
    ok("if input.pressed(1, BTN_RIGHT) then log(1) end\nlocal j = input.just_pressed(2, BTN_A | BTN_B)\nif input.just_released(1, BTN_START) and j then log(2) end"),
    [
      "if (TBCE_InputPressed((1) - 1, BUTTON_RIGHT)) {",
      '  TBCE_LogParam("%d", 1);',
      "}",
      "bool j_1 = TBCE_InputJustPressed((2) - 1, (s16)(BUTTON_A | BUTTON_B));",
      "if (TBCE_InputJustReleased((1) - 1, BUTTON_START) && j_1) {",
      '  TBCE_LogParam("%d", 2);',
      "}",
    ]
  );
});

test("wait_seconds", () => {
  const r = transpile("wait_seconds(0.5)\nif true then wait_seconds(2) end");
  assert.deepStrictEqual(r.diagnostics, []);
  assert.strictEqual(r.waits, 2);
  assert.deepStrictEqual(r.lines.filter((l) => l.includes("@wait")).map((l) => l.trim()), ["//@wait 0.5s", "//@wait 2s"]);
  fails("local n = 1\nwait_seconds(n)", /number literal/);
  fails("wait_seconds(61)", /0\.\.60/);
  fails("local function f() wait_seconds(1) end\nf()", /cannot be used inside a function/);
});

test("actor.move_to is a blocking call marker", () => {
  const r = transpile("actor.move_to(self, 100, -6, 2)\nactor.move_to(a1, 5, 5, 1, MOVE_DIAGONAL)", { actors });
  assert.deepStrictEqual(r.diagnostics, []);
  assert.strictEqual(r.waits, 2);
  assert.deepStrictEqual(r.lines, [
    '//@call {"fn":"actorMoveTo","actor":"self","x":100,"y":-6,"speed":2,"type":"horizontal"}',
    '//@call {"fn":"actorMoveTo","actor":"a1","x":5,"y":5,"speed":1,"type":"diagonal"}',
  ]);
  const bad = (lua, re) => {
    const x = transpile(lua, { actors });
    assert.deepStrictEqual(x.lines, []);
    assert.ok(x.diagnostics.some((d) => re.test(d.message)), JSON.stringify(x.diagnostics));
  };
  bad("actor.move_to(self, 1, 1)", /takes 4 or 5/);
  bad("local n = 1\nactor.move_to(self, n, 1, 1)", /x must be an integer literal/);
  bad("actor.move_to(self, 1, 1, 0)", /at least 1/);
  bad("actor.move_to(self, 1, 1, 1, 7)", /move type must be/);
  bad("actor.move_to(3, 1, 1, 1)", /must be an actor/);
  bad("local function f() actor.move_to(self, 1, 1, 1) end", /cannot be used inside a function/);
  // a loop containing move_to makes locals static
  const loop = transpile("local k = 0\nwhile k < 2 do k = k + 1 actor.move_to(self, 9, 9, 1) end", { actors });
  assert.ok(loop.lines.includes("static s16 k_1;"));
});

test("nested unary minus does not become a decrement", () => {
  assert.deepStrictEqual(ok("local a = 3\nlocal b = -(-a)\nlocal c = -(-3)"), [
    "s16 a_1 = 3;",
    "s16 b_2 = (s16)(-(s32)(s16)(-(s32)a_1));",
    "s16 c_3 = (s16)(-(s32)-3);",
  ]);
});

test("timed camera calls are blocking call markers", () => {
  const r = transpile("camera.scroll_to(160, -8, 2)\ncamera.shake_for(30, 5, true, false)");
  assert.deepStrictEqual(r.diagnostics, []);
  assert.strictEqual(r.waits, 2);
  assert.deepStrictEqual(r.lines, [
    '//@call {"fn":"cameraScrollTo","x":160,"y":-8,"speed":2}',
    '//@call {"fn":"cameraShake","frames":30,"magnitude":5,"x":true,"y":false}',
  ]);
  const bad = (lua, re) => {
    const x = transpile(lua);
    assert.deepStrictEqual(x.lines, []);
    assert.ok(x.diagnostics.some((d) => re.test(d.message)), JSON.stringify(x.diagnostics));
  };
  bad("camera.scroll_to(1, 2)", /takes 3 arguments/);
  bad("camera.scroll_to(1, 2, 0)", /at least 1/);
  bad("local n = 1\ncamera.scroll_to(n, 2, 1)", /x must be an integer literal/);
  bad("camera.shake_for(0, 5, true, true)", /frames must be 1\.\.3600/);
  bad("camera.shake_for(5, 300, true, true)", /magnitude must be 1\.\.255/);
  bad("camera.shake_for(5, 5, 1, true)", /true or false/);
  bad("local function f() camera.scroll_to(1, 1, 1) end", /cannot be used inside a function/);
});

test("handlers become call markers with their own body", () => {
  const r = transpile("local k = 1\non_input(1, BTN_A | BTN_B, function()\n  log(1)\n  wait(5)\nend)\non_timer(2, 60, function() log(2) end)");
  assert.deepStrictEqual(r.diagnostics, []);
  assert.deepStrictEqual(r.lines.slice(1), [
    '//@call {"fn":"onInput","player":1,"buttons":["a","b"],"code":"log(1)\\n  wait(5)"}',
    '//@call {"fn":"onTimer","timer":2,"frames":60,"code":"log(2)"}',
  ]);
  assert.strictEqual(r.waits, 0); // the handler's wait belongs to its own script
});

test("handler errors", () => {
  const bad = (lua, re) => {
    const x = transpile(lua);
    assert.deepStrictEqual(x.lines, []);
    assert.ok(x.diagnostics.some((d) => re.test(d.message)), JSON.stringify(x.diagnostics));
    return x;
  };
  bad("on_input(1, BTN_A)", /on_input\(player/);
  bad("on_input(3, BTN_A, function() end)", /player must be 1 or 2/);
  bad("on_input(1, 5, function() end)", /BTN_\* constants/);
  bad("on_input(1, BTN_A, 5)", /function\(\) \.\.\. end/);
  bad("on_input(1, BTN_A, function(x) end)", /cannot have parameters/);
  bad("on_timer(9, 10, function() end)", /timer must be 1\.\.8/);
  // body errors point at the outer script's line and cannot see outer locals
  const x = bad("local k = 1\non_timer(1, 10, function()\n  log(k)\nend)", /in on_timer handler: unknown variable 'k'/);
  assert.strictEqual(x.diagnostics.find((d) => /unknown variable/.test(d.message)).line, 3);
});

test("// and % use standard C, no GCC statement expressions", () => {
  const lines = ok("local a = -7\nlocal b = a // 2 + a % 3");
  assert.strictEqual(lines[0], "s16 _t1, _t2, _t3, _t4;");
  assert.ok(!lines.join("\n").includes("({"));
});

test("math.random evaluates its first argument once", () => {
  assert.ok(ok("local a = 7\nlog(math.random(a % 3, 9))").join("\n").includes("TBCE_RandomRange(_t3, 9)"));
  assert.ok(ok("log(math.random(1, 9))").join("\n").includes("TBCE_RandomRange(1, 9)"));
});

test("early return jumps to the end of the expanded body", () => {
  assert.deepStrictEqual(ok("local function f(x) if x > 1 then return 5 end return x end\nlog(f(3))"), [
    "s16 _t1;",
    "{",
    "  s16 x_2 = 3;",
    "  if (x_2 > 1) {",
    "    _t1 = 5;",
    "    goto f_end_1;",
    "  }",
    "  _t1 = x_2;",
    "}",
    "f_end_1:;",
    "TBCE_LogParam(\"%d\", _t1);",
  ]);
});

test("labelPrefix keeps labels of several events apart", () => {
  const lua = "local function f(x) if x > 1 then return 5 end return x end\nlog(f(3))";
  assert.ok(transpile(lua, { labelPrefix: "s2_" }).lines.includes("f_end_s2_1:;"));
});

test("a recursive function expands to a loop with its own stack, standard C", () => {
  assert.deepStrictEqual(ok("local function f(x) if x < 1 then return 0 end return f(x - 1) end\nlog(f(3))"), [
    "s16 _t1;",
    "{",
    "  s16 stack1[32][2];",
    "  s16 sp1 = 0;",
    "  s16 ret1 = 0;",
    "  s16 x_2 = 0, _t2 = 0;",
    "  x_2 = 3;",
    "  f_1_start:;",
    "  if (x_2 < 1) {",
    "    ret1 = 0;",
    "    goto f_1_end;",
    "  }",
    "  if (sp1 < 32) {",
    "    stack1[sp1][0] = 1;",
    "    stack1[sp1][1] = x_2;",
    "    sp1++;",
    "    x_2 = (s16)((s32)x_2 - 1);",
    "    goto f_1_start;",
    "  f_1_back1:;",
    "    x_2 = stack1[sp1][1];",
    "  } else ret1 = 0;",
    "  _t2 = ret1;",
    "  ret1 = _t2;",
    "  f_1_end:;",
    "  if (sp1 > 0) {",
    "    sp1--;",
    "    goto f_1_back1;",
    "  }",
    "  _t1 = ret1;",
    "}",
    'TBCE_LogParam("%d", _t1);',
  ]);
});

test("a recursive call saves locals of every block and loop counters", () => {
  const c = ok(`local function f(n)
  if n < 0 then return 0 end
  local s = 0
  for i = 1, 2 do
    local k = i
    if n > 0 then s = s + f(n - 1) + k end
  end
  return s
end
log(f(2))`).join("\n");
  assert.match(c, /s32 i\d+ = 0, lim\d+ = 0;/);
  assert.match(c, /stack\d+\[sp\d+\]\[\d\] = \(s16\)i\d+;/);
  assert.match(c, /k_\d+ = stack\d+\[sp\d+\]\[\d\];/);
  assert.ok(!c.includes("for (s32"));
});

test("a recursive function cannot be called from a recursive function inside it", () => {
  fails(
    "local function f(n)\n  if n < 1 then return 0 end\n  local function g(m) if m < 1 then return 0 end return g(m - 1) + f(0) end\n  return g(n)\nend\nlog(f(2))",
    /'f' cannot be called from 'g'/
  );
});

test("expanding local functions is bounded", () => {
  const lua = ["local function f0(x) return x + 1 end"];
  for (let i = 1; i < 12; i++) lua.push(`local function f${i}(x) return f${i - 1}(x) + f${i - 1}(x) end`);
  fails(lua.join("\n"), /too many local function calls/);
});

// -- review fixes ----------------------------------------------------------

test("int compared with fixed point is widened, not wrapped", () => {
  const c = ok("local x = 200\nif x > 0.5 then log(1) end").join("\n");
  assert.ok(c.includes("if ((s32)x_1 * 256 > 128) {"), c);
  // A literal outside the fixed point range gives a known result.
  assert.ok(ok("local f = 0.5\nif f < 200 then log(2) end").includes("if (1) {"));
  assert.ok(ok("local f = 0.5\nif 300 < f then log(3) end").includes("if (0) {"));
  assert.ok(ok("local f = 0.5\nif f == -300 then log(4) end").includes("if (0) {"));
});

test("hex literals with the digit E stay integers", () => {
  assert.deepStrictEqual(ok("local m = 0x1E\nlocal b = m & 0xE0"), ["s16 m_1 = 30;", "s16 b_2 = (s16)(m_1 & 224);"]);
  assert.deepStrictEqual(ok("wait(0x0E)"), ["//@wait 14"]);
});

test("a tiny wait_seconds is written as a plain decimal", () => {
  assert.deepStrictEqual(ok("wait_seconds(0.0000001)"), ["//@wait 0s"]);
  assert.deepStrictEqual(ok("wait_seconds(0.25)"), ["//@wait 0.25s"]);
});

test("the local function limit error survives nested expansions", () => {
  const lua = [
    "local function h() v1 = v1 + 1 end",
    `local function g() ${"h() ".repeat(20)}end`,
    `local function f() ${"g() ".repeat(20)}end`,
    "f()",
    "f()",
  ].join("\n");
  const r = transpile(lua, { globals: (n) => (n === "v1" ? "VAR_1" : null) });
  assert.deepStrictEqual(r.lines, []);
  assert.strictEqual(r.diagnostics.filter((d) => /too many local function calls/.test(d.message)).length, 1);
});

test("math macros evaluate an argument with a call once", () => {
  const c = ok("log(math.abs(math.random(-5, 5)))\nlog(math.min(math.random(1, 6), 3))").join("\n");
  assert.ok(c.includes("(_t1 = (s16)TBCE_RandomRange(-5, 5), (s16)TBCE_Abs(_t1))"), c);
  assert.ok(c.includes("(_t2 = (s16)TBCE_RandomRange(1, 6), (s16)TBCE_Min(_t2, 3))"), c);
});

test("division by a value that may be zero is guarded, by literal zero is an error", () => {
  const c = ok("local a = 7\nlocal b = 0\nlog(a // b)\nlog(a % b)\nlocal f = a / b").join("\n");
  assert.ok(c.includes("_t2 == 0 ? 0 :"), c);
  assert.ok(c.includes("_t4 == 0 ? 0 :"), c);
  assert.ok(c.includes("_t6 != 0 ? (s16)((s32)_t5 * 256 / _t6) : _t5 > 0 ? 32767 : _t5 < 0 ? -32768 : 0"), c);
  assert.ok(!ok("local a = 7\nlog(a // 2)").join("\n").includes("== 0 ?"));
  fails("log(5 // 0)", /division by zero/);
  fails("log(5 % 0)", /modulo by zero/);
  fails("local f = 5 / 0", /division by zero/);
});

test("shifts follow Lua for negative and large counts", () => {
  const c = ok("local x = 12\nlog(x << -1)\nlog(x << 16)\nlog(x >> 70)\nlog(x >> 20)").join("\n");
  assert.ok(c.includes("(s16)((unsigned long)(s32)x_1 >> 1)"), c);
  assert.ok(c.includes('TBCE_LogParam("%d", 0);'), c);
  assert.ok(c.includes("(s16)((unsigned long long)(long long)x_1 >> 20)"), c);
  const r = ok("local x = 12\nlocal n = 3\nlog(x << n)").join("\n");
  assert.ok(r.includes("_t2 <= -64 || _t2 >= 64 ? 0 : _t2 >= 0 ?"), r);
});

test("handlers can call C functions declared with --@c", () => {
  const r = transpile("--@c void foo(void)\non_input(1, BTN_A, function()\n  foo()\nend)");
  assert.deepStrictEqual(r.diagnostics, []);
  const marker = JSON.parse(r.lines.find((l) => l.startsWith("//@call ")).slice(8));
  assert.match(marker.code, /^--@c void foo\(void\)\n/);
  // Line numbers of handler errors still point at the outer script.
  const bad = transpile("--@c void foo(void)\non_input(1, BTN_A, function()\n  foo()\n  bar()\nend)");
  assert.strictEqual(bad.diagnostics[0].line, 4);
});

test("--@c cannot take the wait names or C keywords", () => {
  fails("--@c void wait(s16 v)\nwait(2)", /'wait' cannot be the name/);
  fails("--@c s16 int(s16 v)", /'int' cannot be the name/);
});
