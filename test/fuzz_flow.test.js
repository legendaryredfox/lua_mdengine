// Randomized differential test for control flow: nested if/elseif/else,
// bounded while / repeat / numeric for, break, shadowing, multiple assignment,
// local functions (incl. recursion) and wait() (a no-op under plain Lua, a
// marker plus static locals in the transpiler). Programs are safe by
// construction, with no model needed: every stored value is `(expr) % 50`, so
// variables stay 0..49 and no intermediate leaves 16 bits; loops carry a
// counter, so they terminate. Output of lua5.4 and of the generated C (built
// with UBSan) must match. Deterministic seed.
const test = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { transpile } = require("../src/transpile");

const have = (cmd) => !spawnSync(cmd, ["--version"]).error;
const skip = !(have("lua5.4") && have("gcc")) && "needs lua5.4 and gcc";

let seed = Number(process.env.LUAMD_FUZZ_SEED || 777);
const COUNT = Number(process.env.LUAMD_FUZZ_COUNT || 60);
const rnd = (n) => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return (seed >> 8) % n;
};
const pick = (list) => list[rnd(list.length)];

class Gen {
  constructor(waits) {
    this.waits = waits;
    this.lines = [];
    this.scopes = [[]]; // readable names; {name, writable}
    this.counter = 0;
    this.fnDepth = 0;
  }
  emit(text, depth) {
    this.lines.push("  ".repeat(depth) + text);
  }
  fresh(prefix) {
    return `${prefix}${++this.counter}`;
  }
  readable() {
    return this.scopes.flat().filter((v) => !v.fn);
  }
  // Functions are scoped like locals.
  functions() {
    return this.scopes.flat().filter((v) => v.fn);
  }
  writable() {
    return this.readable().filter((v) => v.writable);
  }
  leaf() {
    const fns = this.functions();
    if (fns.length && rnd(6) === 0) {
      const f = pick(fns);
      const args = Array.from({ length: f.arity }, (_, k) => (f.small && k === 0 ? rnd(8) : rnd(50)));
      return `${f.name}(${args.join(", ")})`;
    }
    const vars = this.readable();
    if (vars.length && rnd(3)) return pick(vars).name;
    return String(rnd(10));
  }
  // value in 0..49 is not needed; leaves are < 50 so products of two stay < 2500
  small(depth = 2) {
    if (depth <= 1) {
      const op = pick(["+", "-", "*", "//", "%"]);
      const a = this.leaf();
      if (op === "//" || op === "%") return `(${a} ${op} ${1 + rnd(9)})`;
      return `(${a} ${op} ${this.leaf()})`;
    }
    const op = pick(["+", "-"]);
    return `(${this.small(1)} ${op} ${this.small(1)})`;
  }
  value() {
    return `(${this.small(1 + rnd(2))}) % 50`;
  }
  cond() {
    const op = pick(["<", "<=", ">", ">=", "==", "~="]);
    const c = `${this.small(1)} ${op} ${this.small(1)}`;
    if (rnd(3) === 0) return `(${c}) ${pick(["and", "or"])} ${rnd(2) ? "not " : ""}(${this.small(1)} ${pick(["<", ">="])} ${this.leaf()})`;
    return c;
  }
  block(depth, budget, inLoop) {
    this.scopes.push([]);
    const n = 1 + rnd(budget);
    for (let i = 0; i < n; i++) this.stmt(depth, budget - 1, inLoop);
    this.scopes.pop();
  }
  stmt(depth, budget, inLoop) {
    const kinds = ["local", "assign", "log", "swap"];
    if (this.waits && !this.fnDepth && rnd(6) === 0) return this.emit(`wait(${1 + rnd(5)})`, depth);
    if (budget > 0 && depth < 5) kinds.push("if", "while", "for", "repeat", "do", "fn", "ifelse");
    if (this.functions().length) kinds.push("call", "call");
    if (inLoop) kinds.push("break");
    const kind = pick(kinds);
    switch (kind) {
      case "local": {
        const name = this.fresh("l");
        this.emit(`local ${name} = ${this.value()}`, depth);
        this.scopes[this.scopes.length - 1].push({ name, writable: true });
        break;
      }
      case "assign": {
        const w = this.writable();
        if (!w.length) return this.stmt(depth, budget, inLoop);
        this.emit(`${pick(w).name} = ${this.value()}`, depth);
        break;
      }
      case "swap": {
        const w = this.writable();
        if (w.length < 2) return;
        const a = pick(w).name;
        const b = pick(w).name;
        this.emit(`${a}, ${b} = ${b}, ${a}`, depth);
        break;
      }
      case "log": {
        const v = this.readable();
        if (v.length) this.emit(`log(${pick(v).name})`, depth);
        break;
      }
      case "break":
        this.emit(`if ${this.cond()} then break end`, depth);
        break;
      case "if":
        this.emit(`if ${this.cond()} then`, depth);
        this.block(depth + 1, 3, inLoop);
        this.emit("end", depth);
        break;
      case "ifelse":
        this.emit(`if ${this.cond()} then`, depth);
        this.block(depth + 1, 2, inLoop);
        if (rnd(2)) {
          this.emit(`elseif ${this.cond()} then`, depth);
          this.block(depth + 1, 2, inLoop);
        }
        this.emit("else", depth);
        this.block(depth + 1, 2, inLoop);
        this.emit("end", depth);
        break;
      case "while": {
        const c = this.fresh("c");
        this.emit(`local ${c} = 0`, depth);
        this.emit(`while ${c} < ${1 + rnd(4)} and (${this.cond()}) do`, depth);
        this.emit(`${c} = ${c} + 1`, depth + 1);
        this.scopes.push([{ name: c, writable: false }]);
        this.block(depth + 1, 3, true);
        this.scopes.pop();
        this.emit("end", depth);
        break;
      }
      case "repeat": {
        const c = this.fresh("c");
        this.emit(`local ${c} = 0`, depth);
        this.emit("repeat", depth);
        this.emit(`${c} = ${c} + 1`, depth + 1);
        this.scopes.push([{ name: c, writable: false }]);
        this.block(depth + 1, 3, true);
        this.scopes.pop();
        this.emit(`until ${c} >= ${1 + rnd(4)}`, depth);
        break;
      }
      case "for": {
        const i = this.fresh("i");
        const step = pick([1, 1, 2, -1, -2]);
        const lo = rnd(8);
        const hi = step > 0 ? lo + rnd(6) : lo - rnd(6);
        this.emit(`for ${i} = ${lo}, ${hi}${step === 1 ? "" : ", " + step} do`, depth);
        this.scopes.push([{ name: i, writable: false }]);
        this.block(depth + 1, 3, true);
        this.scopes.pop();
        this.emit("end", depth);
        break;
      }
      case "do":
        this.emit("do", depth);
        this.block(depth + 1, 3, inLoop);
        this.emit("end", depth);
        break;
      case "fn": {
        const name = this.fresh("f");
        const params = ["p", "q"].slice(0, 1 + rnd(2)).map((p) => `${p}${this.counter}`);
        if (rnd(3) === 0) {
          // bounded recursion on the first parameter
          this.emit(`local function ${name}(${params.join(", ")})`, depth);
          this.emit(`if ${params[0]} <= 0 then return ${rnd(5)} end`, depth + 1);
          this.emit(`return (${name}(${params[0]} - 1${params[1] ? ", " + params[1] : ""}) + ${params[1] || params[0]}) % 50`, depth + 1);
          this.emit("end", depth);
          this.scopes[this.scopes.length - 1].push({ name, fn: true, arity: params.length, small: true });
        } else {
          this.emit(`local function ${name}(${params.join(", ")})`, depth);
          this.scopes.push(params.map((n) => ({ name: n, writable: false })));
          this.fnDepth++;
          if (rnd(2)) {
            this.emit(`if ${this.cond()} then return ${this.value()} end`, depth + 1);
          }
          const w = this.writable();
          if (w.length && rnd(2)) {
            const v = pick(w).name;
            this.emit(`${v} = (${v} + ${params[0]}) % 50`, depth + 1);
          }
          if (rnd(3) === 0) {
            this.emit(`for i = 1, ${1 + rnd(4)} do`, depth + 1);
            this.emit(`if i == ${params[0]} % 4 then return ${this.value()} end`, depth + 2);
            this.emit("end", depth + 1);
          }
          this.emit(`return ${this.value()}`, depth + 1);
          this.fnDepth--;
          this.scopes.pop();
          this.emit("end", depth);
          this.scopes[this.scopes.length - 1].push({ name, fn: true, arity: params.length });
        }
        break;
      }
      case "call": {
        const f = pick(this.functions());
        const args = Array.from({ length: f.arity }, (_, k) => (f.small && k === 0 ? `(${this.small(1)}) % 8` : `(${this.small(1)}) % 50`));
        const name = this.fresh("l");
        this.emit(`local ${name} = ${f.name}(${args.join(", ")})`, depth);
        this.scopes[this.scopes.length - 1].push({ name, writable: true });
        break;
      }
    }
  }
}

function program(waits) {
  const g = new Gen(waits);
  for (let i = 0; i < 3; i++) {
    const name = g.fresh("g");
    g.emit(`local ${name} = ${rnd(10)}`, 0);
    g.scopes[0].push({ name, writable: true });
  }
  const n = 4 + rnd(5);
  for (let i = 0; i < n; i++) g.stmt(0, 3, false);
  for (const v of g.scopes[0].filter((x) => !x.fn)) g.emit(`log(${v.name})`, 0);
  return g.lines.join("\n");
}

function check(dir, name, lua) {
  const luaFile = path.join(dir, `${name}.lua`);
  fs.writeFileSync(luaFile, `local function log(n) print(n) end\nlocal function wait(n) end\n${lua}\n`);
  const expected = spawnSync("lua5.4", [luaFile], { encoding: "utf8", timeout: 10000 });
  assert.strictEqual(expected.status, 0, expected.stderr + "\n" + lua);

  const r = transpile(lua);
  assert.deepStrictEqual(r.diagnostics, [], JSON.stringify(r.diagnostics) + "\n" + lua);
  const cFile = path.join(dir, `${name}.c`);
  fs.writeFileSync(
    cFile,
    `#include <stdio.h>\n#include <stdint.h>\n#include <stdbool.h>\ntypedef int16_t s16;\ntypedef int32_t s32;\n` +
      `#define TBCE_LogParam(f, v) printf(f "\\n", (int)(v))\nint main(void) {\n${r.lines.join("\n")}\nreturn 0;\n}\n`
  );
  const exe = path.join(dir, name);
  const cc = spawnSync("gcc", ["-w", "-fsanitize=undefined", "-fno-sanitize-recover=all", "-o", exe, cFile], { encoding: "utf8" });
  assert.strictEqual(cc.status, 0, cc.stderr + "\n" + lua);
  const actual = spawnSync(exe, { encoding: "utf8", timeout: 10000 });
  assert.strictEqual(actual.status, 0, actual.stderr + "\n" + lua);
  assert.strictEqual(actual.stdout, expected.stdout, `program:\n${lua}\n--- C:\n${r.lines.join("\n")}`);
}

for (const waits of [false, true]) {
  test(`fuzz flow${waits ? " with waits" : ""}: ${COUNT} programs agree between lua5.4 and C`, { skip }, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "luamd-flow-"));
    for (let i = 0; i < COUNT; i++) check(dir, `p${i}`, program(waits));
    fs.rmSync(dir, { recursive: true, force: true });
  });
}
