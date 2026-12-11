// Binding table: Lua dotted name -> C call.
//   c       C function name
//   format  optional printf-like template, args substituted by position ($1, $2)
//   params  list of "int" | "bool"
//   returns "void" | "int" | "bool"
// Only add entries whose C side was seen in the engine sources.
const call = (c, params, returns = "void", requires) => ({ c, params, returns, requires });

const CAM = "TBCE_NEEDS_CAMERA";
const PHYS = "TBCE_NEEDS_PHYSICS";
const CYCLE = "TBCE_NEEDS_PALETTE_CYCLE";
const WAVE = "TBCE_NEEDS_LINE_WAVE";

// Constants usable as plain names in Lua (all ints).
const constants = {
  DIR_NONE: "DIR_NONE",
  DIR_UP: "DIR_UP",
  DIR_DOWN: "DIR_DOWN",
  DIR_LEFT: "DIR_LEFT",
  DIR_RIGHT: "DIR_RIGHT",
  // Gamepad buttons (SGDK joy.h); combine with |, e.g. BTN_A | BTN_B.
  BTN_UP: "BUTTON_UP",
  BTN_DOWN: "BUTTON_DOWN",
  BTN_LEFT: "BUTTON_LEFT",
  BTN_RIGHT: "BUTTON_RIGHT",
  BTN_A: "BUTTON_A",
  BTN_B: "BUTTON_B",
  BTN_C: "BUTTON_C",
  BTN_START: "BUTTON_START",
  BTN_X: "BUTTON_X",
  BTN_Y: "BUTTON_Y",
  BTN_Z: "BUTTON_Z",
  BTN_MODE: "BUTTON_MODE",
  // Palette cycle direction (TBCE_PaletteCycle.h), engine 1.1.0+.
  CYCLE_FORWARD: "TBCE_PALETTE_CYCLE_FORWARD",
  CYCLE_BACKWARD: "TBCE_PALETTE_CYCLE_BACKWARD",
  CYCLE_PINGPONG: "TBCE_PALETTE_CYCLE_PINGPONG",
  // Planes (SGDK VDPPlane) for scroll.wave_*; AXIS_* pick what the wave offsets.
  PLANE_A: "BG_A",
  PLANE_B: "BG_B",
  AXIS_HORIZONTAL: "0",
  AXIS_VERTICAL: "1",
};

const bindings = {
  // TBCE_LogParam(fmt, value) is used by the engine HAL (TBCE_Hal.c).
  log: {
    format: 'TBCE_LogParam("%d", $1)',
    params: ["int"],
    returns: "void",
  },

  // Math: macros from modules/TBCE_Math.h (always available). They evaluate
  // arguments more than once, so arguments that are not a plain name or
  // number go through temporaries (once): math.random or a user C function
  // would run twice. Same names and results as Lua's math library for
  // in-range integers (Lua wraps at 64 bits, C at 16: math.abs(-32768) wraps).
  "math.abs": { format: "(s16)TBCE_Abs($1)", params: ["num"], returns: "num", once: [0] },
  "math.min": { format: "(s16)TBCE_Min($1, $2)", params: ["num", "num"], returns: "num", once: [0, 1] },
  "math.max": { format: "(s16)TBCE_Max($1, $2)", params: ["num", "num"], returns: "num", once: [0, 1] },
  // Not in Lua: TBCE_Clamp(value, min, max).
  "math.clamp": { format: "(s16)TBCE_Clamp($1, $2, $3)", params: ["num", "num", "num"], returns: "num", once: [0, 1, 2] },
  // math.random(min, max): inclusive, like Lua. Only the two argument form.
  // TBCE_RandomRange uses its first argument twice in one expression.
  "math.random": { format: "(s16)TBCE_RandomRange($1, $2)", params: ["int", "int"], returns: "int", once: [0] },

  // Fixed point (ff16, 8.8) to integer.
  "math.floor": { format: "$1", formatFix: "(s16)($1 >> 8)", params: ["num"], returns: "int" },
  "math.ceil": { format: "$1", formatFix: "(s16)(((s32)$1 + 255) >> 8)", params: ["num"], returns: "int" },

  // Trig (TBCE_Math.c): angles are DEGREES, any int (wrapped mod 360).
  // Not named sin/cos/atan: Lua's use radians and floats.
  "math.sin100": call("TBCE_Sin", ["int"], "int"), // sin(deg) * 100, -100..100
  "math.cos100": call("TBCE_Cos", ["int"], "int"), // cos(deg) * 100, -100..100
  "math.atan2_deg": call("TBCE_Atan2", ["int", "int"], "int"), // (y, x) -> 0..359

  // Input (TBCE_Hal.h macros; C shape seen in a real export). Player is 1 or 2
  // (the editor's numbering), buttons are BTN_* constants. With several buttons
  // ORed the test is true when ANY of them matches.
  "input.pressed": { format: "TBCE_InputPressed(($1) - 1, $2)", params: ["int", "int"], returns: "bool" },
  "input.just_pressed": { format: "TBCE_InputJustPressed(($1) - 1, $2)", params: ["int", "int"], returns: "bool" },
  "input.just_released": { format: "TBCE_InputJustReleased(($1) - 1, $2)", params: ["int", "int"], returns: "bool" },

  // Actors (modules/core TBCE_Actor.h; C shapes seen in a real export). The
  // first argument is an actor handle: `self` or a picker a1..a4. Several of
  // these are multi-statement macros, fine because calls are always emitted as
  // braced statements. Velocities are pixels per second.
  "actor.set_position": call("TBCE_ActorTeleportXY", ["actor", "int", "int"]),
  "actor.translate": { format: "TBCE_ActorSetRelativeX($1, $2); TBCE_ActorSetRelativeY($1, $3)", params: ["actor", "int", "int"], returns: "void" },
  "actor.get_x": { format: "(s16)TBCE_ActorGetX($1)", params: ["actor"], returns: "int" },
  "actor.get_y": { format: "(s16)TBCE_ActorGetY($1)", params: ["actor"], returns: "int" },
  "actor.set_velocity_x": call("TBCE_ActorSetVelocityX", ["actor", "int"], "void", PHYS),
  "actor.set_velocity_y": call("TBCE_ActorSetVelocityY", ["actor", "int"], "void", PHYS),
  "actor.get_velocity_x": call("TBCE_ActorGetVelocityX", ["actor"], "int", PHYS),
  "actor.get_velocity_y": call("TBCE_ActorGetVelocityY", ["actor"], "int", PHYS),
  "actor.set_direction": call("TBCE_ActorSetDirection", ["actor", "int"]),
  "actor.get_direction": { format: "(s16)TBCE_ActorGetDirection($1)", params: ["actor"], returns: "int" },
  "actor.show": call("TBCE_ActorShow", ["actor"]),
  "actor.hide": call("TBCE_ActorHide", ["actor"]),
  "actor.set_frame": call("TBCE_ActorSpriteSetFrame", ["actor", "int"]),
  "actor.flip_x": call("TBCE_ActorFlipX", ["actor", "bool"]),
  "actor.flip_y": call("TBCE_ActorFlipY", ["actor", "bool"]),

  // Camera: non-blocking calls, signatures from appData/engine/modules/TBCE_Camera.h.
// The whole header sits behind #ifdef TBCE_NEEDS_CAMERA, so each entry requires it.
  "camera.set_position": call("TBCE_CameraSetPosition", ["int", "int"], "void", CAM),
  "camera.set_offset": call("TBCE_CameraSetOffset", ["int", "int"], "void", CAM),
  "camera.set_deadzone": call("TBCE_CameraSetDeadzone", ["int", "int", "int", "int"], "void", CAM),
  "camera.set_bounds": call("TBCE_CameraSetBounds", ["int", "int", "int", "int"], "void", CAM),
  "camera.set_lerp": call("TBCE_CameraSetLerp", ["int"], "void", CAM),
  "camera.stop_follow": call("TBCE_CameraStopFollow", [], "void", CAM),
  "camera.reset": call("TBCE_CameraReset", [], "void", CAM),
  // Starts a shake that runs until stopped; no timed variant (needs suspension).
  "camera.shake": call("TBCE_CameraShake", ["bool", "bool", "int"], "void", CAM),
  "camera.stop_shake": call("TBCE_CameraStopShake", [], "void", CAM),

  // Palette cycling (engine 1.1.0+, modules/TBCE_PaletteCycle.h; C shape seen in
  // a real export of the stock Palette Cycle events). channel: independent
  // cycles (TBCE_MAX_PALETTE_CYCLES, default 1: only channel 0). slot: palette
  // 0..3. first/last: colors 0..15 to rotate. frames: delay per step.
  // Starting a running channel replaces it.
  "palette.cycle_start": call("TBCE_PaletteCycleStart", ["int", "int", "int", "int", "int", "int"], "void", CYCLE),
  "palette.cycle_stop": call("TBCE_PaletteCycleStop", ["int"], "void", CYCLE),

  // Scroll line wave (engine 1.1.0+, SGDK vdp_wave.h through the HAL macros
  // TBCE_LineWaveStart/Stop). One wave per plane; a new one replaces the old.
  // scroll.wave_start(plane, axis, amplitude, wavelength, speed, first, last).
  "scroll.wave_start": call("TBCE_LineWaveStart", ["int", "int", "int", "int", "int", "int", "int"], "void", WAVE),
  "scroll.wave_stop": call("TBCE_LineWaveStop", ["int"], "void", WAVE),
};

// scene.change(s1) / scene.change_at(s1, x, y, DIR_LEFT) / scene.restart():
// scene switching goes through the engine's own helpers (the scene id becomes a
// script parameter there), so these only describe the call; the event makes it.
const MOVES = { MOVE_HORIZONTAL: "horizontal", MOVE_VERTICAL: "vertical", MOVE_DIAGONAL: "diagonal" };
const DIRS = { DIR_UP: "up", DIR_DOWN: "down", DIR_LEFT: "left", DIR_RIGHT: "right" };

function sceneArg(em, e, name) {
  const r = em.expr(e.arguments[0]);
  if (!r.type) return null;
  if (r.type !== "scene") {
    em.error(e.arguments[0], `${name} argument 1 must be a scene (s1), got ${r.type}`);
    return null;
  }
  return r.code;
}

Object.assign(bindings, {
  "scene.change": {
    params: ["scene"],
    returns: "void",
    intrinsic(em, e, name) {
      if (e.arguments.length !== 1) return em.error(e, `${name} takes 1 argument, got ${e.arguments.length}`), null;
      const scene = sceneArg(em, e, name);
      return scene && { fn: "sceneSwitch", scene };
    },
  },
  "scene.change_at": {
    params: ["scene", "int", "int", "int"],
    returns: "void",
    intrinsic(em, e, name) {
      if (e.arguments.length !== 4) return em.error(e, `${name} takes 4 arguments, got ${e.arguments.length}`), null;
      const scene = sceneArg(em, e, name);
      const x = em.literalArg(e.arguments[1], "scene.change_at x");
      const y = em.literalArg(e.arguments[2], "scene.change_at y");
      const d = e.arguments[3];
      const dir = d.type === "Identifier" && DIRS[d.name];
      if (!dir) em.error(d, "scene.change_at direction must be DIR_UP, DIR_DOWN, DIR_LEFT or DIR_RIGHT");
      if (scene === null || x === null || y === null || !dir) return null;
      return { fn: "sceneSwitch", scene, x, y, dir };
    },
  },
  // Blocking: the script suspends until the actor arrives. The engine helper
  // actorMoveToScriptValues writes the whole resume/poll sequence.
  "actor.move_to": {
    params: ["actor", "int", "int", "int"],
    returns: "void",
    intrinsic(em, e, name) {
      const n = e.arguments.length;
      if (n < 4 || n > 5) return em.error(e, `${name} takes 4 or 5 arguments, got ${n}`), null;
      if (em.fns.length) return em.error(e, `${name}() cannot be used inside a function`), null;
      const h = e.arguments[0];
      const handle = em.expr(h);
      if (handle.type && handle.type !== "actor") em.error(h, `${name} argument 1 must be an actor, got ${handle.type}`);
      const x = em.literalArg(e.arguments[1], `${name} x`);
      const y = em.literalArg(e.arguments[2], `${name} y`);
      const speed = em.literalArg(e.arguments[3], `${name} speed`);
      let type = "horizontal";
      if (n === 5) {
        const t = e.arguments[4];
        type = t.type === "Identifier" && MOVES[t.name];
        if (!type) em.error(t, `${name} move type must be MOVE_HORIZONTAL, MOVE_VERTICAL or MOVE_DIAGONAL`);
      }
      if (speed !== null && speed < 1) em.error(e.arguments[3], `${name} speed must be at least 1`);
      if (handle.type !== "actor" || x === null || y === null || speed === null || speed < 1 || !type) return null;
      em.waits++; // needs the "can wait" event
      return { fn: "actorMoveTo", actor: h.name, x, y, speed, type };
    },
  },
  // Timed camera calls (engine helpers, blocking like actor.move_to; literals only).
  "camera.scroll_to": {
    params: ["int", "int", "int"],
    returns: "void",
    intrinsic(em, e, name) {
      if (e.arguments.length !== 3) return em.error(e, `${name} takes 3 arguments (x, y, speed), got ${e.arguments.length}`), null;
      if (em.fns.length) return em.error(e, `${name}() cannot be used inside a function`), null;
      const x = em.literalArg(e.arguments[0], `${name} x`);
      const y = em.literalArg(e.arguments[1], `${name} y`);
      const speed = em.literalArg(e.arguments[2], `${name} speed`);
      if (speed !== null && speed < 1) em.error(e.arguments[2], `${name} speed must be at least 1`);
      if (x === null || y === null || speed === null || speed < 1) return null;
      em.waits++;
      return { fn: "cameraScrollTo", x, y, speed };
    },
  },
  "camera.shake_for": {
    params: ["int", "int", "bool", "bool"],
    returns: "void",
    intrinsic(em, e, name) {
      if (e.arguments.length !== 4) return em.error(e, `${name} takes 4 arguments (frames, magnitude, horizontal, vertical), got ${e.arguments.length}`), null;
      if (em.fns.length) return em.error(e, `${name}() cannot be used inside a function`), null;
      const frames = em.literalArg(e.arguments[0], `${name} frames`);
      const magnitude = em.literalArg(e.arguments[1], `${name} magnitude`);
      const flags = [2, 3].map((i) => {
        const a = e.arguments[i];
        if (a.type !== "BooleanLiteral") return em.error(a, `${name} horizontal/vertical must be true or false`), null;
        return a.value;
      });
      if (frames !== null && (frames < 1 || frames > 3600)) em.error(e.arguments[0], `${name} frames must be 1..3600`);
      if (magnitude !== null && (magnitude < 1 || magnitude > 255)) em.error(e.arguments[1], `${name} magnitude must be 1..255`);
      if (frames === null || magnitude === null || flags.includes(null) || frames < 1 || frames > 3600 || magnitude < 1 || magnitude > 255) return null;
      em.waits++;
      return { fn: "cameraShake", frames, magnitude, x: flags[0], y: flags[1] };
    },
  },
  // Handlers: separate sub-scripts built from an anonymous function. Locals of
  // the outer script are not visible inside (the body is its own script).
  "on_input": {
    params: ["int", "int", "function"],
    returns: "void",
    intrinsic(em, e, name) {
      if (e.arguments.length !== 3) return em.error(e, `${name}(player, button, function() ... end)`), null;
      const player = em.literalArg(e.arguments[0], `${name} player`);
      if (player !== null && player !== 1 && player !== 2) em.error(e.arguments[0], `${name} player must be 1 or 2`);
      const buttons = [];
      const walk = (n) => {
        if (n.type === "BinaryExpression" && n.operator === "|") return walk(n.left) && walk(n.right);
        if (n.type === "Identifier" && /^BTN_[A-Z]+$/.test(n.name) && em.constants[n.name]) {
          buttons.push(n.name.slice(4).toLowerCase());
          return true;
        }
        em.error(n, `${name} button must be BTN_* constants joined with |`);
        return false;
      };
      const ok = walk(e.arguments[1]);
      const code = em.handlerBody(e.arguments[2], name);
      if (player === null || (player !== 1 && player !== 2) || !ok || code === null) return null;
      return { fn: "onInput", player, buttons, code };
    },
  },
  "on_timer": {
    params: ["int", "int", "function"],
    returns: "void",
    intrinsic(em, e, name) {
      if (e.arguments.length !== 3) return em.error(e, `${name}(timer, frames, function() ... end)`), null;
      const timer = em.literalArg(e.arguments[0], `${name} timer`);
      const frames = em.literalArg(e.arguments[1], `${name} frames`);
      if (timer !== null && (timer < 1 || timer > 8)) em.error(e.arguments[0], `${name} timer must be 1..8`);
      if (frames !== null && (frames < 1 || frames > 3600)) em.error(e.arguments[1], `${name} frames must be 1..3600`);
      const code = em.handlerBody(e.arguments[2], name);
      if (timer === null || frames === null || timer < 1 || timer > 8 || frames < 1 || frames > 3600 || code === null) return null;
      return { fn: "onTimer", timer, frames, code };
    },
  },
  "scene.restart": {
    params: [],
    returns: "void",
    intrinsic(em, e, name) {
      if (e.arguments.length) return em.error(e, `${name} takes no arguments`), null;
      return { fn: "sceneRestart" };
    },
  },
});

module.exports = { bindings, constants };
