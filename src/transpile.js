const { parse } = require("./parser");
const { emit } = require("./emitter");
const { bindings } = require("./bindings");

// Lua source -> { lines, diagnostics }. If any error diagnostic exists,
// lines is empty: never hand back partial C.
function transpile(code, opts = {}) {
  const parsed = parse(code);
  if (parsed.error) {
    return {
      lines: [],
      diagnostics: [{ severity: "error", ...parsed.error }],
    };
  }
  const result = emit(parsed.ast, opts.bindings || bindings);
  if (result.diagnostics.some((d) => d.severity === "error")) {
    result.lines = [];
  }
  return result;
}

module.exports = { transpile };
