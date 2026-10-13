const { parse } = require("./parser");
const { emit } = require("./emitter");
const { bindings } = require("./bindings");

// Lua source -> { lines, diagnostics }. opts.globals(name) maps a name to the
// C lvalue of an engine variable (or null if unknown). If any error diagnostic exists,
// lines is empty: never hand back partial C.
function transpile(code, opts = {}) {
  const parsed = parse(code);
  if (parsed.error) {
    return {
      lines: [],
      diagnostics: [{ severity: "error", ...parsed.error }],
    };
  }
  const result = emit(parsed.ast, opts.bindings || bindings, { globals: opts.globals });
  if (result.diagnostics.some((d) => d.severity === "error")) {
    result.lines = [];
  }
  return result;
}

module.exports = { transpile };
