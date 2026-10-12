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
