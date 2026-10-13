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
