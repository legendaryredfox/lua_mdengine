const { transpile } = require("./transpile");
const { varFields, resolver, sharedSlotWarnings, actorFields, actorResolver, sceneFields, sceneResolver } = require("./varFields");

// Builds a Lua Script event. canWait events are marked asyncEvent so the
// engine compiles the surrounding script as a resumable callback; only those
// accept wait(frames) at the top level of the Lua code.
function createLuaEvent({ id, name, canWait }) {
  const fields = [
    ...varFields("Lua"),
    ...actorFields("Lua"),
    ...sceneFields("Lua"),
    {
      key: "code",
      label: "Lua code",
      type: "code",
      codeLanguage: "lua",
      defaultValue: "",
      flexBasis: "100%",
    },
  ];

  // Events compiled so far, to keep C labels distinct inside one script. The
  // two Lua events are separate bundles with separate counters.
  let compiled = 0;

  const compile = (input, helpers) => {
    const { cmnt, startLine, endLine, emitStmt, stmtRaw, warnings, variableAccess, registerCDefine, wait, actorExpression, sceneSwitchUsingScriptValues, sceneRestart, actorMoveToScriptValues, cameraScrollToScriptValues, cameraShakeScriptValue, inputScriptSet, timerScriptSet } = helpers;

    const code = String(input.code || "").trimEnd();
    if (!code) return;

    const used = new Set();
    const globals = resolver(input, variableAccess, used);
    const actors = actorResolver(input, actorExpression);
    const result = transpile(code, { globals, actors, scenes: sceneResolver(input), labelPrefix: `${canWait ? "w" : "s"}${++compiled}_` });
    const suspended = result.waits > 0;
    if (suspended && !canWait && result.lines.length) {
      warnings(`${name}: wait() needs the "Lua Script (can wait)" event`);
      return;
    }

    for (const d of result.diagnostics) {
      warnings(`${name} line ${d.line}: ${d.message}`);
    }
    for (const w of sharedSlotWarnings(input, used)) warnings(`${name}: ${w}`);
    if (!result.lines.length) return;

    // Turn on the engine modules the script uses (registerCDefine adds the
    // TBCE_ prefix: "NEEDS_CAMERA" -> #define TBCE_NEEDS_CAMERA 1).
    for (const macro of result.requires || []) registerCDefine(macro.replace(/^TBCE_/, ""));

    // Engine helper calls the Lua code asked for (see CALL_MARK in the emitter).
    const num = (value) => ({ type: "number", value });
    const engineCall = (m) => {
      if (m.fn === "sceneRestart") return sceneRestart();
      if (m.fn === "onInput") return inputScriptSet(m.buttons, handlerScript(m.code), m.player);
      if (m.fn === "onTimer") return timerScriptSet(m.frames, handlerScript(m.code), String(m.timer), "frames");
      if (m.fn === "cameraScrollTo") return cameraScrollToScriptValues(num(m.x), num(m.y), m.speed, "pixels");
      if (m.fn === "cameraShake") return cameraShakeScriptValue(m.x, m.y, m.frames, num(m.magnitude), "frames");
      if (m.fn === "actorMoveTo") {
        const id = m.actor === "self" ? "$self$" : input[m.actor];
        return actorMoveToScriptValues(id, num(m.x), num(m.y), m.type, m.speed, false, "pixels");
      }
      if (m.fn === "sceneSwitch") {
        const at = m.x !== undefined;
        sceneSwitchUsingScriptValues(input.sceneId, num(at ? m.x : -1), num(at ? m.y : -1), at ? m.dir : "-1", false, false, "pixels");
      }
    };

    // A handler body becomes a sub-script made of one async Lua event that
    // carries the same pickers, so the engine compiles it through this file again.
    // Ids differ across events, both bundles and nesting levels: event kind,
    // this compile's number, handler number.
    let handlers = 0;
    const self = String(compiled).padStart(5, "0").slice(-5);
    const handlerScript = (code) => [
      {
        command: "PLUGIN_LUA_SCRIPT_ASYNC",
        args: { ...input, code },
        id: `00000000-0000-4000-8000-${canWait ? 1 : 0}${self}${String(++handlers).padStart(6, "0")}`,
      },
    ];

    cmnt("Lua Script");
    startLine();
    // One block keeps Lua locals out of the surrounding callback. Waits stay
    // inside it: the engine's wait helper emits a resume label, and C allows
    // jumping to a label inside a nested block (locals are static for that).
    emitStmt(stmtRaw("{"));
    for (const line of result.lines) {
      const w = /^\s*\/\/@wait ([\d.]+)(s?)$/.exec(line);
      const c = /^\s*\/\/@call (.*)$/.exec(line);
      if (w) {
        endLine(true);
        wait({ type: "number", value: Number(w[1]) }, w[2] ? "time" : "frames");
        startLine();
      } else if (c) {
        endLine(true);
        engineCall(JSON.parse(c[1]));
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
