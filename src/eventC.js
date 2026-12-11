const { substituteVars } = require("./cvars");
const { varFields, resolver, sharedSlotWarnings } = require("./varFields");
const { usedModules } = require("./cmodules");

const id = "PLUGIN_C_SCRIPT";
const groups = ["EVENT_GROUP_PLUGINS"];
const name = "C Script";

const fields = [
  ...varFields("C"),
  {
    key: "code",
    label: "C code",
    description: "C statements. v1..v8 name the variables picked above.",
    type: "code",
    codeLanguage: "c",
    defaultValue: "",
    flexBasis: "100%",
  },
];

const compile = (input, helpers) => {
  const { cmnt, startLine, endLine, emitStmt, stmtRaw, warnings, variableAccess, registerCDefine } = helpers;

  const source = String(input.code || "").trimEnd();
  if (!source) return;

  const used = new Set();
  const { code, unresolved } = substituteVars(source, resolver(input, variableAccess, used));
  for (const v of unresolved) {
    warnings(`C Script: '${v}' is used but no variable is picked for it`);
  }
  for (const w of sharedSlotWarnings(input, used)) warnings(`C Script: ${w}`);

  // Switch on the engine modules the snippet calls into.
  for (const define of usedModules(code)) registerCDefine(define);

  cmnt("C Script");
  startLine();
  // Own block: declarations in the snippet do not leak into the callback.
  emitStmt(stmtRaw("{"));
  for (const line of code.split("\n")) emitStmt(stmtRaw("  " + line));
  emitStmt(stmtRaw("}"));
  endLine(true);
};

module.exports = { id, name, groups, fields, compile };
