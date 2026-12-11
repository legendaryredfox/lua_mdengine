// Lua comment directives that bind user C functions:
//   --@c s16 clamp_speed(s16 v, s16 max)
//   --@c void play(bool loop);
// Types: void (return only), s16 or int, bool, ff16 (fixed point). The
// prototype is emitted as `extern ...;` in front of the script, because
// scene code does not include plugin headers.
const TYPES = { s16: "int", int: "int", bool: "bool", ff16: "fix" };
const CTYPES = { int: "s16", bool: "bool", fix: "ff16" };

const LINE = /^\s*--\s*@c\s+(.*?)\s*;?\s*$/;
const PROTO = /^(\w+)\s+([A-Za-z_]\w*)\s*\(([^)]*)\)$/;

// Names a declaration cannot take: C keywords (and stdbool's macros) give
// broken C, wait and wait_seconds are always the engine wait.
const RESERVED = new Set([
  "auto", "break", "case", "char", "const", "continue", "default", "do", "double", "else", "enum",
  "extern", "float", "for", "goto", "if", "inline", "int", "long", "register", "restrict", "return",
  "short", "signed", "sizeof", "static", "struct", "switch", "typedef", "union", "unsigned", "void",
  "volatile", "while", "bool", "true", "false", "wait", "wait_seconds",
]);

// The directive lines of a script, to hand on to a handler's own script.
function directiveLines(code) {
  return code.split("\n").filter((text) => LINE.test(text));
}

// Returns { bindings: { name: binding }, errors: [{ line, message }] }.
function extractDecls(code) {
  const bindings = {};
  const errors = [];
  code.split("\n").forEach((text, idx) => {
    const m = LINE.exec(text);
    if (!m) return;
    const line = idx + 1;
    const p = PROTO.exec(m[1]);
    if (!p) return errors.push({ line, message: `bad C declaration '${m[1]}' (expected: --@c type name(type arg, ...))` });
    const [, retName, name, rawParams] = p;
    if (RESERVED.has(name)) return errors.push({ line, message: `'${name}' cannot be the name of a C function here` });
    const returns = retName === "void" ? "void" : TYPES[retName];
    if (!returns) return errors.push({ line, message: `unsupported return type '${retName}' (void, s16, int, bool, ff16)` });
    const params = [];
    const list = rawParams.trim();
    if (list && list !== "void") {
      for (const part of list.split(",")) {
        const tm = /^\s*(\w+)(?:\s+[A-Za-z_]\w*)?\s*$/.exec(part);
        const t = tm && TYPES[tm[1]];
        if (!t) return errors.push({ line, message: `unsupported parameter '${part.trim()}' (s16, int, bool, ff16)` });
        params.push(t);
      }
    }
    if (bindings[name]) return errors.push({ line, message: `'${name}' declared twice` });
    const ctypes = params.map((t) => CTYPES[t]).join(", ") || "void";
    const cret = returns === "void" ? "void" : CTYPES[returns];
    bindings[name] = { c: name, params, returns, prototype: `extern ${cret} ${name}(${ctypes});` };
  });
  return { bindings, errors };
}

module.exports = { extractDecls, directiveLines };
