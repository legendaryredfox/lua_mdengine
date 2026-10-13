const { transpile } = require("./transpile");

const id = "PLUGIN_LUA_SCRIPT";
const groups = ["EVENT_GROUP_PLUGINS"];
const name = "Lua Script";

// Variable slots: pick an engine variable in the editor, use it by name in
// Lua (v1..v8, ints). The build maps variable ids to C indexes, so the
// transpiler asks helpers.variableAccess, which also registers the usage.
const VAR_SLOTS = ["v1", "v2", "v3", "v4", "v5", "v6", "v7", "v8"];

const fields = [
  ...VAR_SLOTS.map((key) => ({
    key,
    label: `Lua variable ${key}`,
    description: `Engine variable that Lua code reads and writes as '${key}'`,
    type: "variable",
    defaultValue: "LAST_VARIABLE",
    width: "50%",
  })),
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
    globals: (name) => (VAR_SLOTS.includes(name) && input[name] ? variableAccess(input[name]) : null),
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
