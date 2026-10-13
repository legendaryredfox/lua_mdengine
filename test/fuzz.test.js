// Randomized differential test: small integer/boolean programs run under
// lua5.4 and as generated C (host gcc), outputs must match. Deterministic seed.
// Generated expressions are rejected when any intermediate leaves 16 bits or
// divides by zero, since the transpiler wraps at 16 bits (documented) and Lua
// does not.
const test = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { transpile } = require("../src/transpile");

const have = (cmd) => !spawnSync(cmd, ["--version"]).error;
const skip = !(have("lua5.4") && have("gcc")) && "needs lua5.4 and gcc";

let seed = Number(process.env.LUAMD_FUZZ_SEED || 12345);
const COUNT = Number(process.env.LUAMD_FUZZ_COUNT || 60);
const rnd = (n) => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed % n;
};
const pick = (list) => list[rnd(list.length)];

const floorDiv = (a, b) => Math.floor(a / b);
const floorMod = (a, b) => a - Math.floor(a / b) * b;
const fits = (v) => v >= -32768 && v <= 32767;

// Integer expression: returns { src, val } or null when it must be rejected.
function intExpr(depth, vars) {
  if (depth === 0 || rnd(4) === 0) {
    if (vars.length && rnd(2)) {
      const v = pick(vars);
      return { src: v.name, val: v.val };
    }
    const n = rnd(19) - 9;
    return { src: n < 0 ? `(${n})` : String(n), val: n };
  }
  const op = pick(["+", "-", "*", "//", "%", "&", "|", "~", "neg", "paren"]);
  const a = intExpr(depth - 1, vars);
  if (!a) return null;
  if (op === "neg") return fits(-a.val) ? { src: `(-${a.src})`, val: -a.val } : null;
  if (op === "paren") return { src: `(${a.src})`, val: a.val };
  const b = intExpr(depth - 1, vars);
  if (!b) return null;
  let val;
  switch (op) {
    case "+": val = a.val + b.val; break;
    case "-": val = a.val - b.val; break;
    case "*": val = a.val * b.val; break;
    case "//": if (b.val === 0) return null; val = floorDiv(a.val, b.val); break;
    case "%": if (b.val === 0) return null; val = floorMod(a.val, b.val); break;
    case "&": val = a.val & b.val; break;
    case "|": val = a.val | b.val; break;
    case "~": val = a.val ^ b.val; break;
  }
  return fits(val) ? { src: `${a.src} ${op} ${b.src}`, val } : null;
}

function boolExpr(depth, vars) {
  if (depth === 0 || rnd(3) === 0) {
    const a = intExpr(2, vars);
    const b = intExpr(2, vars);
    if (!a || !b) return null;
    const op = pick(["<", "<=", ">", ">=", "==", "~="]);
    const val = { "<": a.val < b.val, "<=": a.val <= b.val, ">": a.val > b.val, ">=": a.val >= b.val, "==": a.val === b.val, "~=": a.val !== b.val }[op];
    return { src: `(${a.src} ${op} ${b.src})`, val };
  }
  const op = pick(["and", "or", "not"]);
  const a = boolExpr(depth - 1, vars);
  if (!a) return null;
  if (op === "not") return { src: `(not ${a.src})`, val: !a.val };
  const b = boolExpr(depth - 1, vars);
  if (!b) return null;
  return { src: `(${a.src} ${op} ${b.src})`, val: op === "and" ? a.val && b.val : a.val || b.val };
}

function program() {
  const lines = [];
  const vars = [];
  for (let i = 0; i < 8; i++) {
    const kind = rnd(3);
    if (kind < 2) {
      const e = intExpr(3, vars);
      if (!e) continue;
      const name = `x${i}`;
      lines.push(`local ${name} = ${e.src}`);
      lines.push(`log(${name})`);
      vars.push({ name, val: e.val });
    } else {
      const b = boolExpr(2, vars);
      if (!b) continue;
      lines.push(`if ${b.src} then log(1) else log(0) end`);
    }
  }
  return lines.join("\n");
}

test(`fuzz: ${COUNT} random programs agree between lua5.4 and C`, { skip }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "luamd-fuzz-"));
  const progs = Array.from({ length: COUNT }, program).filter((p) => p.trim());
  assert.ok(progs.length > COUNT * 0.6);
  progs.forEach((lua, idx) => {
    const luaFile = path.join(dir, `p${idx}.lua`);
    fs.writeFileSync(luaFile, `local function log(n) print(n) end\n${lua}\n`);
    const expected = spawnSync("lua5.4", [luaFile], { encoding: "utf8" });
    assert.strictEqual(expected.status, 0, expected.stderr + "\n" + lua);

    const r = transpile(lua);
    assert.deepStrictEqual(r.diagnostics, [], lua);
    const cFile = path.join(dir, `p${idx}.c`);
    fs.writeFileSync(
      cFile,
      `#include <stdio.h>\n#include <stdint.h>\n#include <stdbool.h>\ntypedef int16_t s16;\ntypedef int32_t s32;\n` +
        `#define TBCE_LogParam(f, v) printf(f "\\n", (int)(v))\nint main(void) {\n${r.lines.join("\n")}\nreturn 0;\n}\n`
    );
    const exe = path.join(dir, `p${idx}`);
    const cc = spawnSync("gcc", ["-w", "-o", exe, cFile], { encoding: "utf8" });
    assert.strictEqual(cc.status, 0, cc.stderr + "\n" + lua);
    const actual = spawnSync(exe, { encoding: "utf8" });
    assert.strictEqual(actual.stdout, expected.stdout, `program:\n${lua}`);
  });
  fs.rmSync(dir, { recursive: true, force: true });
});

// Fixed point: quarter-step values so every product (multiples of 1/16) is
// exact in 8.8. Observed through math.floor(e * 16).
function fixExpr(depth, vars) {
  if (depth === 0 || rnd(4) === 0) {
    if (vars.length && rnd(2)) {
      const v = pick(vars);
      return { src: v.name, val: v.val };
    }
    const q = rnd(25) - 12; // -3.0 .. 3.0 in steps of 0.25
    const val = q / 4;
    const src = Number.isInteger(val) && rnd(2) ? String(val) : val.toFixed(2);
    return { src: val < 0 ? `(${src})` : src, val };
  }
  const op = pick(["+", "-", "*", "neg"]);
  const a = fixExpr(depth - 1, vars);
  if (!a) return null;
  if (op === "neg") return { src: `(-${a.src})`, val: -a.val };
  const b = fixExpr(depth - 1, vars);
  if (!b) return null;
  const val = op === "+" ? a.val + b.val : op === "-" ? a.val - b.val : a.val * b.val;
  if (Math.abs(val) > 7.5 || (op === "*" && Math.abs(val * 16 - Math.round(val * 16)) > 1e-9)) return null;
  return { src: `(${a.src} ${op} ${b.src})`, val };
}

test(`fuzz: ${COUNT} random fixed point programs agree between lua5.4 and C`, { skip }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "luamd-fuzz-"));
  let made = 0;
  for (let idx = 0; idx < COUNT; idx++) {
    const vars = [];
    const lines = [];
    for (let i = 0; i < 5; i++) {
      const e = fixExpr(3, vars);
      if (!e) continue;
      lines.push(`local f${i} = ${e.src} + 0.0`);
      lines.push(`log(math.floor(f${i} * 16))`);
      vars.push({ name: `f${i}`, val: e.val });
    }
    if (!lines.length) continue;
    made++;
    const lua = lines.join("\n");
    const luaFile = path.join(dir, `f${idx}.lua`);
    fs.writeFileSync(luaFile, `local function log(n) print(n) end\n${lua}\n`);
    const expected = spawnSync("lua5.4", [luaFile], { encoding: "utf8" });
    assert.strictEqual(expected.status, 0, expected.stderr + "\n" + lua);
    const r = transpile(lua);
    assert.deepStrictEqual(r.diagnostics, [], lua);
    const cFile = path.join(dir, `f${idx}.c`);
    fs.writeFileSync(
      cFile,
      `#include <stdio.h>\n#include <stdint.h>\n#include <stdbool.h>\ntypedef int16_t s16;\ntypedef int16_t ff16;\ntypedef int32_t s32;\n` +
        `#define TBCE_LogParam(f, v) printf(f "\\n", (int)(v))\nint main(void) {\n${r.lines.join("\n")}\nreturn 0;\n}\n`
    );
    const exe = path.join(dir, `f${idx}`);
    const cc = spawnSync("gcc", ["-w", "-o", exe, cFile], { encoding: "utf8" });
    assert.strictEqual(cc.status, 0, cc.stderr + "\n" + lua);
    assert.strictEqual(spawnSync(exe, { encoding: "utf8" }).stdout, expected.stdout, `program:\n${lua}`);
  }
  assert.ok(made > COUNT * 0.6);
  fs.rmSync(dir, { recursive: true, force: true });
});
