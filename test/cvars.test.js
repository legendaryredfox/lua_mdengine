const test = require("node:test");
const assert = require("node:assert");
const { substituteVars } = require("../src/cvars");

const map = { v1: "TBCE_Variables[3]", v2: "TBCE_Variables[0]" };
const sub = (c) => substituteVars(c, (n) => map[n] || null);

test("replaces slot names with parenthesized lvalues", () => {
  assert.strictEqual(sub("v1 = v2 + 1;").code, "(TBCE_Variables[3]) = (TBCE_Variables[0]) + 1;");
  assert.strictEqual(sub("v1++;").code, "(TBCE_Variables[3])++;");
});

test("skips comments, strings, chars, members and longer identifiers", () => {
  const src = '// v1 here\n/* v2 */ puts("v1"); c = \'v\'; s.v1 = p->v2; v10x = 1; my_v1 = 2; x = 0x1v1;';
  assert.strictEqual(sub(src).code, src);
});

test("reports slots without a picked variable", () => {
  const r = sub("v1 = v3;");
  assert.strictEqual(r.code, "(TBCE_Variables[3]) = v3;");
  assert.deepStrictEqual(r.unresolved, ["v3"]);
});

test("event compile emits a wrapped block and warns", () => {
  const { compile } = require("../src/eventC");
  const out = [];
  const helpers = {
    cmnt: () => {},
    startLine: () => {},
    endLine: () => {},
    emitStmt: (s) => out.push(s),
    stmtRaw: (s) => s,
    warnings: (m) => out.push("WARN " + m),
    variableAccess: (id) => `TBCE_Variables[${id}]`,
    registerCDefine: (d) => out.push("DEFINE " + d),
  };
  compile({ code: "v1 = v2 + 1;\nv3 = 0;", v1: "4", v2: "5" }, helpers);
  assert.deepStrictEqual(out, [
    "WARN C Script: 'v3' is used but no variable is picked for it",
    "{",
    "  (TBCE_Variables[4]) = (TBCE_Variables[5]) + 1;",
    "  v3 = 0;",
    "}",
  ]);
});

test("usedModules finds engine modules from API names", () => {
  const { usedModules } = require("../src/cmodules");
  assert.deepStrictEqual(usedModules("TBCE_CameraShake(1,0,2); TBCE_TimerStart(0); TBCE_Variables[0] = 1;"), ["NEEDS_CAMERA", "NEEDS_TIMERS"]);
  assert.deepStrictEqual(usedModules('// TBCE_CameraReset();\n/* TBCE_TweenStart */ puts("TBCE_Physics");'), []);
  assert.deepStrictEqual(usedModules("x = TBCE_ActorHide;"), []);
  assert.deepStrictEqual(usedModules("TBCE_PaletteCycleStop(0); TBCE_LineWaveStop(BG_A);"), ["NEEDS_LINE_WAVE", "NEEDS_PALETTE_CYCLE"]);
});

test("C event registers the modules it uses", () => {
  const { compile } = require("../src/eventC");
  const out = [];
  const helpers = {
    cmnt: () => {}, startLine: () => {}, endLine: () => {}, emitStmt: () => {}, stmtRaw: (s) => s,
    warnings: () => {}, variableAccess: () => "", registerCDefine: (d) => out.push(d),
  };
  compile({ code: "TBCE_CameraReset();" }, helpers);
  assert.deepStrictEqual(out, ["NEEDS_CAMERA"]);
});

test("usedModules turns physics on for actor velocity and acceleration", () => {
  const { usedModules } = require("../src/cmodules");
  assert.deepStrictEqual(usedModules("TBCE_ActorSetVelocityX(a, 60);"), ["NEEDS_PHYSICS"]);
  assert.deepStrictEqual(usedModules("s16 v = TBCE_ActorGetAccelerationY(a);"), ["NEEDS_PHYSICS"]);
});

test("slots that share an engine variable are reported", () => {
  const { compile } = require("../src/eventC");
  const warns = [];
  const helpers = {
    cmnt: () => {}, startLine: () => {}, endLine: () => {}, emitStmt: () => {}, stmtRaw: (s) => s,
    warnings: (m) => warns.push(m), variableAccess: (id) => `V[${id}]`, registerCDefine: () => {},
  };
  compile({ code: "v2 = v1 + 1;", v1: "4", v2: "4", v3: "4" }, helpers);
  assert.deepStrictEqual(warns, ["C Script: v1, v2 are the same engine variable; pick a different variable for each"]);
});
