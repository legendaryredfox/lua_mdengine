const { transpile } = require("./transpile");
const { varFields, resolver, actorFields, actorResolver } = require("./varFields");

let eventCounter = 0;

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
    let result = transpile(code, { globals, actors });
    const suspended = result.parts && result.parts.waits.length > 0;
    if (suspended && result.lines.length) {
      if (!canWait) {
        warnings(`${name}: wait() needs the "Lua Script (can wait)" event`);
        return;
      }
      // Locals become static in the callback: keep names unique per event.
      result = transpile(code, { globals, actors, prefix: `e${++eventCounter}_` });
    }

    for (const d of result.diagnostics) {
      warnings(`${name} line ${d.line}: ${d.message}`);
    }
    if (!result.lines.length) return;

    // Turn on the engine modules the script uses (registerCDefine adds the
    // TBCE_ prefix: "NEEDS_CAMERA" -> #define TBCE_NEEDS_CAMERA 1).
    for (const macro of result.requires || []) registerCDefine(macro.replace(/^TBCE_/, ""));

    cmnt("Lua Script");
    const block = (lines) => {
      emitStmt(stmtRaw("{"));
      for (const line of lines) emitStmt(stmtRaw("  " + line));
      emitStmt(stmtRaw("}"));
    };

    if (!suspended) {
      startLine();
      // Wrap in a block so Lua locals do not leak into the surrounding callback.
      block(result.lines);
      endLine(true);
      return;
    }

    const { prelude, segments, waits } = result.parts;
    segments.forEach((seg, i) => {
      if (seg.length || (i === 0 && prelude.length)) {
        startLine();
        if (i === 0) for (const line of prelude) emitStmt(stmtRaw(line));
        if (seg.length) block(seg);
        endLine(true);
      }
      if (i < waits.length) wait({ type: "number", value: waits[i] }, "frames");
    });
  };

  const event = { id, name, groups: ["EVENT_GROUP_PLUGINS"], fields, compile };
  if (canWait) event.asyncEvent = true;
  return event;
}

module.exports = { createLuaEvent };
