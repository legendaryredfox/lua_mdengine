// Binding table: Lua dotted name -> C call.
//   c       C function name
//   format  optional printf-like template, args substituted by position ($1, $2)
//   params  list of "int" | "bool"
//   returns "void" | "int" | "bool"
// Only add entries whose C side was seen in the engine sources.
const call = (c, params, returns = "void", requires) => ({ c, params, returns, requires });

const CAM = "TBCE_NEEDS_CAMERA";

const bindings = {
  // TBCE_LogParam(fmt, value) is used by the engine HAL (TBCE_Hal.c).
  log: {
    format: 'TBCE_LogParam("%d", $1)',
    params: ["int"],
    returns: "void",
  },

  // Math: macros from modules/TBCE_Math.h (always available). They evaluate
  // arguments more than once, harmless today since no bound function with side
  // effects returns a value. Same names and results as Lua's math library for
  // in-range integers (Lua wraps at 64 bits, C at 16: math.abs(-32768) wraps).
  "math.abs": { format: "(s16)TBCE_Abs($1)", params: ["num"], returns: "num" },
  "math.min": { format: "(s16)TBCE_Min($1, $2)", params: ["num", "num"], returns: "num" },
  "math.max": { format: "(s16)TBCE_Max($1, $2)", params: ["num", "num"], returns: "num" },
  // Not in Lua: TBCE_Clamp(value, min, max).
  "math.clamp": { format: "(s16)TBCE_Clamp($1, $2, $3)", params: ["num", "num", "num"], returns: "num" },
  // Fixed point (ff16, 8.8) to integer.
  "math.floor": { format: "$1", formatFix: "(s16)($1 >> 8)", params: ["num"], returns: "int" },
  "math.ceil": { format: "$1", formatFix: "(s16)(((s32)$1 + 255) >> 8)", params: ["num"], returns: "int" },

  // Trig (TBCE_Math.c): angles are DEGREES, any int (wrapped mod 360).
  // Not named sin/cos/atan: Lua's use radians and floats.
  "math.sin100": call("TBCE_Sin", ["int"], "int"), // sin(deg) * 100, -100..100
  "math.cos100": call("TBCE_Cos", ["int"], "int"), // cos(deg) * 100, -100..100
  "math.atan2_deg": call("TBCE_Atan2", ["int", "int"], "int"), // (y, x) -> 0..359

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
};

module.exports = { bindings };
