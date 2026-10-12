const { transpile } = require("./transpile");

const id = "PLUGIN_LUA_SCRIPT";
const groups = ["EVENT_GROUP_PLUGINS"];
const name = "Lua Script";

const fields = [
  {
    key: "code",
    label: "Lua code",
    type: "code",
    codeLanguage: "lua",
    defaultValue: "",
    flexBasis: "100%",
  },
];

const compile = (input, helpers) => {
  const { cmnt, startLine, endLine, emitStmt, stmtRaw, warnings } = helpers;

  const code = String(input.code || "").trimEnd();
  if (!code) return;

  const { lines, diagnostics } = transpile(code);
  for (const d of diagnostics) {
    warnings(`Lua Script line ${d.line}: ${d.message}`);
  }
  if (!lines.length) return;

  cmnt("Lua Script");
  startLine();
  // Wrap in a block so Lua locals do not leak into the surrounding callback.
  emitStmt(stmtRaw("{"));
  for (const line of lines) emitStmt(stmtRaw("  " + line));
  emitStmt(stmtRaw("}"));
  endLine(true);
};

module.exports = {
  id,
  name,
  groups,
  fields,
  compile,
};
