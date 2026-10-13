const { transpile } = require("./transpile");
const { varFields, resolver, actorFields, actorResolver } = require("./varFields");

// Builds a Lua Script event. canWait events are marked asyncEvent so the
// engine compiles the surrounding script as a resumable callback; only those
// accept wait(frames) at the top level of the Lua code.
function createLuaEvent({ id, name, canWait }) {
  const fields = [
    ...varFields("Lua"),
    ...actorFields("Lua"),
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
    const { cmnt, startLine, endLine, emitStmt, stmtRaw, warnings, variableAccess, registerCDefine, wait, actorExpression } = helpers;

    const code = String(input.code || "").trimEnd();
    if (!code) return;

    const globals = resolver(input, variableAccess);
    const actors = actorResolver(input, actorExpression);
    const result = transpile(code, { globals, actors });
    const suspended = result.waits > 0;
    if (suspended && !canWait && result.lines.length) {
      warnings(`${name}: wait() needs the "Lua Script (can wait)" event`);
      return;
    }

    for (const d of result.diagnostics) {
      warnings(`${name} line ${d.line}: ${d.message}`);
    }
    if (!result.lines.length) return;

    // Turn on the engine modules the script uses (registerCDefine adds the
    // TBCE_ prefix: "NEEDS_CAMERA" -> #define TBCE_NEEDS_CAMERA 1).
    for (const macro of result.requires || []) registerCDefine(macro.replace(/^TBCE_/, ""));

    cmnt("Lua Script");
    startLine();
    // One block keeps Lua locals out of the surrounding callback. Waits stay
    // inside it: the engine's wait helper emits a resume label, and C allows
    // jumping to a label inside a nested block (locals are static for that).
    emitStmt(stmtRaw("{"));
    for (const line of result.lines) {
      const m = /^\s*\/\/@wait (\d+)$/.exec(line);
      if (m) {
        endLine(true);
        wait({ type: "number", value: Number(m[1]) }, "frames");
        startLine();
      } else {
        emitStmt(stmtRaw("  " + line));
      }
    }
    emitStmt(stmtRaw("}"));
    endLine(true);
  };

  const event = { id, name, groups: ["EVENT_GROUP_PLUGINS"], fields, compile };
  if (canWait) event.asyncEvent = true;
  return event;
}

module.exports = { createLuaEvent };
