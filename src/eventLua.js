const { transpile } = require("./transpile");
const { varFields, resolver } = require("./varFields");

const id = "PLUGIN_LUA_SCRIPT";
const groups = ["EVENT_GROUP_PLUGINS"];
const name = "Lua Script";

const fields = [
  ...varFields("Lua"),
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
  const { cmnt, startLine, endLine, emitStmt, stmtRaw, warnings, variableAccess, registerCDefine } = helpers;

  const code = String(input.code || "").trimEnd();
  if (!code) return;

  const { lines, diagnostics, requires } = transpile(code, {
    globals: resolver(input, variableAccess),
  });
  for (const d of diagnostics) {
    warnings(`Lua Script line ${d.line}: ${d.message}`);
  }
  if (!lines.length) return;

  // Turn on the engine modules the script uses (registerCDefine adds the
  // TBCE_ prefix: "NEEDS_CAMERA" -> #define TBCE_NEEDS_CAMERA 1).
  for (const macro of requires || []) registerCDefine(macro.replace(/^TBCE_/, ""));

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
