// Run the same program under real Lua 5.4 and under gcc-compiled transpiled C,
// compare printed output. Skipped when lua5.4 or gcc are missing.
const test = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { transpile } = require("../src/transpile");

const have = (cmd) => spawnSync(cmd, ["--version"]).status !== null && !spawnSync(cmd, ["--version"]).error;
const skip = !(have("lua5.4") && have("gcc")) && "needs lua5.4 and gcc";

// clang with every warning an error, as stricter compilers may treat them.
// The SNES engine's compiler follows clang 23: prefer it when installed.
const CLANG_STRICT = ["-std=c99", "-pedantic-errors", "-Wall", "-Wextra", "-Werror"];
const CLANG = process.env.CLANG || ["clang-23", "clang"].find(have);

// Lua prelude: log(n) prints n. C side: TBCE_LogParam prints "%d\n".
const programs = {
  waits_in_flow: `
    local total = 0
    for i = 1, 4 do
      total = total + i
      if i % 2 == 0 then wait(3) end
    end
    log(total)
    local k = 0
    while k < 3 do
      k = k + 1
      wait(1)
      local sq = k * k
      log(sq)
    end
    repeat k = k - 1 wait(2) until k == 0
    log(k)`,
  waits: `
    local function twice(x) return x * 2 end
    local n = 1
    log(n)
    wait(10)
    n = twice(n) + 3
    log(n)
    for i = 1, 3 do n = n + i end
    wait(5)
    log(n)
    local m = n * 2
    wait(1)
    log(m)`,
  fixed: `
    local f = 1.5
    local g = f * 2.5 + 1
    log(math.floor(g * 4))
    log(math.floor(g))
    local h = -0.25
    log(math.floor(h))
    local q = 7 / 2
    log(math.floor(q * 2))
    log(math.floor(10 / 4 / 0.5))
    local r = 3 / f
    log(math.floor(r * 10))
    f = 3
    if f > 2.5 and f < 4 then log(1) end
    if g >= 4 then log(2) end
    log(math.floor(-g))`,
  functions: `
    local function fact(n)
      if n <= 1 then return 1 end
      return n * fact(n - 1)
    end
    log(fact(5))
    local total = 0
    local function add(x)
      total = total + x
    end
    add(3)
    add(4)
    log(total)
    local function even(n)
      return n % 2 == 0
    end
    if even(total) then log(1) else log(0) end
    if even(total + 1) then log(1) else log(0) end
    local function sum_to(n)
      local s = 0
      for i = 1, n do
        if i > 100 then return s end
        s = s + i
      end
      return s
    end
    log(sum_to(10))`,
  math: `
    local a = -7
    log(math.abs(a))
    log(math.abs(3))
    log(math.min(a, 4))
    log(math.max(a, 4))
    log(math.max(math.min(a * 2, 9), -3))`,
  repeat_until: `
    local n = 0
    repeat
      local sq = n * n
      n = n + 1
      if n == 4 then break end
    until sq > 20
    log(n)
    repeat n = n + 3 until n > 10
    log(n)`,
  multi_assign: `
    local a = 1
    local b = 2
    a, b = b, a
    log(a)
    log(b)
    a, b = a + b, a - b
    log(a)
    log(b)`,
  loops: `
    local sum = 0
    for i = 1, 10 do sum = sum + i end
    log(sum)
    for i = 10, 1, -3 do log(i) end
    local n = 0
    while n < 5 do
      n = n + 1
      if n == 3 then break end
    end
    log(n)`,
  floordiv_mod: `
    for _, a in ipairs({}) do end
    local a = -7
    local b = 2
    log(a // b)
    log(a % b)
    log(7 // -2)
    log(7 % -2)
    log(-7 // -2)
    log(-7 % -2)
    log(6 // 3)
    log(6 % 3)`.replace("for _, a in ipairs({}) do end\n", ""),
  inline_functions: `
    local n = 0
    local function bump(by)
      n = n + by
      return n
    end
    local function clampish(x, hi)
      if x > hi then return hi end
      for i = 1, 3 do
        if x == i then
          do return i * 100 end
        end
      end
      while x < 0 do
        x = x + 5
        if x == 2 then return -1 end
      end
      return x
    end
    local function positive(x)
      return bump(0) > x and x >= 0
    end
    local function nothing(x)
      if x > 2 then log(x) return end
      log(-x)
    end
    log(bump(1) + bump(2) * bump(3))
    log(n + bump(4))
    log((n + 0) + bump(4))
    local a, b = n, bump(5)
    log(a)
    log(b)
    log(clampish(clampish(50, 9), 7))
    log(clampish(2, 9) + clampish(-8, 9) + clampish(-6, 9))
    if bump(1) < 0 then log(1) elseif bump(1) < 0 then log(2) elseif bump(1) > 0 then log(n) else log(4) end
    if n < 0 and bump(100) > 0 then log(5) end
    if n > 0 or bump(100) > 0 then log(n) end
    if not (n > 0 and bump(1) > 0 and bump(1) < 0) or positive(3) then log(n) end
    while bump(1) < 40 do
      if n % 2 == 0 then nothing(n % 7) end
      if n > 35 then break end
    end
    repeat local k = bump(2) until k > 50 or positive(90)
    log(n)
    for i = bump(-40), bump(3), 1 do log(i) end
    nothing(1)
    local x = 1
    local function outer(p)
      local function inner(q) return q * 10 + x end
      local x = 5
      return inner(p) + x
    end
    local x = 2
    log(outer(x))
    bump(1)
    log(n)
    n, a = bump(1), n
    log(n)
    log(a)
    local function half(v) return v / 2 end
    log(math.floor(half(7) * 2 + half(3)))`,
  floordiv_nested: `
    local n = 0
    local function next(step)
      n = n + step
      return n
    end
    local function digits(x)
      if x < 10 then return x % 7 end
      return digits(x // 10) + x % 10 // 2
    end
    log(next(3) // next(1) % 5)
    log(-next(5) % (next(2) // 3))
    log(digits(9876))
    for i = -20 // 3, 20 % 7 do
      if i % 3 == 0 and i // 2 < 2 then log(i) end
    end
    while n % 4 ~= 0 do n = n + 1 end
    log(n)`,
  logic: `
    local a = 5
    local f = a > 3 and a < 10
    if f then log(1) else log(0) end
    if not f or a == 0 then log(1) else log(0) end
    local t = true
    if t == (a > 1) then log(7) end`,
  bits: `
    local x = 12
    log(x & 5)
    log(x | 3)
    log(x ~ 5)
    log(x << 2)
    log(x >> 1)
    log(~x)`,
  recursion: `
    local function fact(n)
      if n <= 1 then return 1 end
      return n * fact(n - 1)
    end
    local function fib(n)
      if n < 2 then return n end
      return fib(n - 1) + fib(n - 2)
    end
    log(fact(7))
    log(fib(12))
    log(3 + fact(4) * 2)
    for i = 0, 5 do log(fib(i)) end`,
  recursion_blocks: `
    local calls = 0
    local function walk(depth, width)
      calls = calls + 1
      if depth == 0 then return width end
      local total = 0
      for i = 1, width do
        local w = i
        if i % 2 == 1 then
          local inner = walk(depth - 1, w) * 2
          total = total + inner
        else
          total = total + walk(depth - 1, width - w) - 1
        end
      end
      return total
    end
    log(walk(3, 3))
    log(calls)
    local function even(n)
      if n == 0 then return true end
      return not even(n - 1)
    end
    if even(10) and not even(7) then log(1) end
    local hits = 0
    local function count(n)
      if n > 0 then
        hits = hits + n
        count(n - 1)
      end
    end
    count(6)
    log(hits)`,
  recursion_mixed: `
    local function sq(x) return x * x end
    local function sumsq(n)
      if n == 0 then return 0 end
      local function twice(v)
        if v <= 0 then return 0 end
        return 2 + twice(v - 1)
      end
      return sq(n) + sumsq(n - 1) + twice(1) - 2
    end
    local function pow(b, e)
      if e == 0 then return 1 end
      local half = pow(b, e // 2)
      if e % 2 == 0 then return half * half end
      return half * half * b
    end
    log(sumsq(6))
    log(pow(3, 5))
    log(pow(2, 10))
    local a = 2
    if a > 1 and sumsq(3) == 14 then log(14) end
    log(-3 << 2)
    local neg = -3
    local f = neg + 0.5
    log(math.floor(f))
    log(math.floor(neg / 2))`,
  shifts_compare: `
    local x = -1000
    local counts = 0
    for n = -70, 70, 7 do
      log((x << n) & 255)
      log((x >> n) & 255)
      counts = counts + 1
    end
    log(counts)
    log((x >> 20) & 4095)
    log((x << -3) & 255)
    local big = 200
    if big > 0.5 then log(1) end
    if big >= 127.5 then log(2) end
    local f = 0.25
    if f < 300 then log(3) end
    if -300 < f then log(4) end
    if big * 2 > f then log(5) end
    local m = 0x1E
    log(m + 0xE0)`,
  nested: `
    local total = 0
    for i = 1, 4 do
      for j = i, 4 do
        if (i + j) % 2 == 0 then total = total + i * j end
      end
    end
    log(total)
    do local total = 100 log(total) end
    log(total)`,
};

for (const [name, lua] of Object.entries(programs)) {
  test(`differential: ${name}`, { skip }, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "luamd-"));
    const luaFile = path.join(dir, "p.lua");
    fs.writeFileSync(luaFile, `local function log(n) print(n) end\nlocal function wait(n) end\n${lua}\n`);
    const expected = spawnSync("lua5.4", [luaFile], { encoding: "utf8" });
    assert.strictEqual(expected.status, 0, expected.stderr);

    const r = transpile(lua);
    assert.deepStrictEqual(r.diagnostics, []);
    const cFile = path.join(dir, "p.c");
    fs.writeFileSync(
      cFile,
      `#include <stdio.h>\n#include <stdint.h>\n#include <stdbool.h>\ntypedef int16_t s16;\ntypedef int16_t ff16;\ntypedef int32_t s32;\n` +
        `#define TBCE_Abs(VAL) (((VAL) < 0)?-(VAL):(VAL))\n#define TBCE_Min(A,B) (((A)<(B))?(A):(B))\n` +
        `#define TBCE_Max(A,B) (((A)>(B))?(A):(B))\n` +
        `#define TBCE_Clamp(VAL, MIN, MAX) TBCE_Min( MAX, TBCE_Max(MIN, VAL) )\n` +
        `#define TBCE_LogParam(f, v) printf(f "\\n", (int)(v))\n` +
        `int main(void) {\n${r.lines.join("\n")}\nreturn 0;\n}\n`
    );
    const exe = path.join(dir, "p");
    const cc = spawnSync("gcc", ["-Wall", "-Werror", "-Wno-unused-variable", "-Wno-unused-function", "-o", exe, cFile], { encoding: "utf8" });
    assert.strictEqual(cc.status, 0, cc.stderr + "\n" + fs.readFileSync(cFile, "utf8"));
    const actual = spawnSync(exe, { encoding: "utf8" });
    assert.strictEqual(actual.stdout, expected.stdout);

    // Other consoles do not build with GCC (the SNES engine uses LLVM-MOS):
    // the C must be standard C99, free of clang warnings and of undefined
    // behaviour, also where int has 16 bits (msp430 stands in for the 65816).
    if (CLANG) {
      const strict = spawnSync(CLANG, [...CLANG_STRICT, "-fsanitize=undefined", "-fno-sanitize-recover=all", "-o", exe, cFile], { encoding: "utf8" });
      assert.strictEqual(strict.status, 0, strict.stderr);
      const run = spawnSync(exe, { encoding: "utf8" });
      assert.strictEqual(run.stderr, "");
      assert.strictEqual(run.stdout, expected.stdout);
      const int16 = spawnSync(CLANG, [...CLANG_STRICT, "--target=msp430", "-ffreestanding", "-fsyntax-only", "-include", "stdint.h", "-include", "stdbool.h", "-x", "c", "-"], {
        input: `typedef int16_t s16;\ntypedef int32_t s32;\n#define TBCE_LogParam(f, v) ((void)(v))\n` +
          `#define TBCE_Abs(VAL) (((VAL) < 0)?-(VAL):(VAL))\n#define TBCE_Min(A,B) (((A)<(B))?(A):(B))\n#define TBCE_Max(A,B) (((A)>(B))?(A):(B))\n` +
          `#define TBCE_Clamp(VAL, MIN, MAX) TBCE_Min( MAX, TBCE_Max(MIN, VAL) )\n` +
          `int main(void) {\n${r.lines.join("\n")}\nreturn 0;\n}\n`,
        encoding: "utf8",
      });
      assert.strictEqual(int16.status, 0, int16.stderr);
    }
  });
}

// User C function bound through a --@c directive; the Lua side defines the
// same function so both runs must agree.
test("differential: user C function", { skip }, () => {
  const lua = `--@c s16 limit(s16 v, s16 max)
local a = limit(9, 5)
log(a)
log(limit(-3, 5))`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "luamd-"));
  const luaFile = path.join(dir, "p.lua");
  fs.writeFileSync(
    luaFile,
    `local function log(n) print(n) end\nfunction limit(v, max) if v > max then return max end return v end\n${lua}\n`
  );
  const expected = spawnSync("lua5.4", [luaFile], { encoding: "utf8" });
  assert.strictEqual(expected.status, 0, expected.stderr);

  const r = transpile(lua);
  assert.deepStrictEqual(r.diagnostics, []);
  const cFile = path.join(dir, "p.c");
  fs.writeFileSync(
    cFile,
    `#include <stdio.h>\n#include <stdint.h>\n#include <stdbool.h>\ntypedef int16_t s16;\ntypedef int32_t s32;\n` +
      `#define TBCE_LogParam(f, v) printf(f "\\n", (int)(v))\n` +
      `s16 limit(s16 v, s16 max) { return v > max ? max : v; }\n` +
      `int main(void) {\n${r.lines.join("\n")}\nreturn 0;\n}\n`
  );
  const exe = path.join(dir, "p");
  const cc = spawnSync("gcc", ["-Wall", "-Werror", "-o", exe, cFile], { encoding: "utf8" });
  assert.strictEqual(cc.status, 0, cc.stderr);
  assert.strictEqual(spawnSync(exe, { encoding: "utf8" }).stdout, expected.stdout);
});

// Deeper than the stack of a recursive function: the call that does not fit
// gives 0 instead of overflowing memory.
test("differential: recursion deeper than the stack gives 0", { skip }, () => {
  const r = transpile("local function d(n) if n == 0 then return 0 end return 1 + d(n - 1) end\nlog(d(100))\nlog(d(5))");
  assert.deepStrictEqual(r.diagnostics, []);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "luamd-"));
  const cFile = path.join(dir, "p.c");
  fs.writeFileSync(
    cFile,
    `#include <stdio.h>\n#include <stdint.h>\n#include <stdbool.h>\ntypedef int16_t s16;\ntypedef int32_t s32;\n` +
      `#define TBCE_LogParam(f, v) printf(f "\\n", (int)(v))\n` +
      `int main(void) {\n${r.lines.join("\n")}\nreturn 0;\n}\n`
  );
  const exe = path.join(dir, "p");
  const cc = spawnSync("gcc", ["-Wall", "-Werror", "-fsanitize=address,undefined", "-o", exe, cFile], { encoding: "utf8" });
  assert.strictEqual(cc.status, 0, cc.stderr);
  // The first call plus 32 saved frames: the 34th nested call gives 0.
  assert.strictEqual(spawnSync(exe, { encoding: "utf8" }).stdout, "33\n5\n");
});
