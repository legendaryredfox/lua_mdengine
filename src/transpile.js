const { parse } = require("./parser");
const { emit } = require("./emitter");
const { bindings, constants } = require("./bindings");
const { extractDecls } = require("./cdecl");

// Lua source -> { lines, diagnostics }. opts.globals(name) maps a name to the
// C lvalue of an engine variable (or null if unknown). If any error diagnostic exists,
// lines is empty: never hand back partial C.
function transpile(code, opts = {}) {
  const decls = extractDecls(code);
  if (decls.errors.length) {
    return { lines: [], diagnostics: decls.errors.map((e) => ({ severity: "error", ...e })) };
  }
  const base = opts.bindings || bindings;
  for (const name of Object.keys(decls.bindings)) {
    if (base[name]) {
      return {
        lines: [],
        diagnostics: [{ severity: "error", line: 0, message: `'${name}' is already a built-in binding` }],
      };
    }
  }
  const merged = { ...base, ...decls.bindings };
  const parsed = parse(code);
  if (parsed.error) {
    return {
      lines: [],
      diagnostics: [{ severity: "error", ...parsed.error }],
    };
  }
  const result = emit(parsed.ast, merged, {
    globals: opts.globals,
    actors: opts.actors,
    scenes: opts.scenes,
    constants,
    prefix: opts.prefix,
    labelPrefix: opts.labelPrefix,
    source: code,
    // Handler bodies (on_input(...)) are separate scripts: check them with the
    // same rules now so errors show up with the outer script's line numbers.
    validateBody: (body) => transpile(body, { ...opts, prefix: undefined }).diagnostics,
  });
  if (result.diagnostics.some((d) => d.severity === "error")) {
    result.lines = [];
  }
  return result;
}

module.exports = { transpile };
