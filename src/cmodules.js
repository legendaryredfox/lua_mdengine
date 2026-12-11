// Engine modules a C snippet needs, found from the API names it uses. The
// stock events turn modules on with helpers.registerCDefine("NEEDS_X"), which
// writes `#define TBCE_NEEDS_X 1`; raw C has to ask for them too.
// Only modules whose header is guarded by exactly one switch are listed, so a
// wrong guess cannot enable something half dependent.
const PREFIXES = [
  ["TBCE_Camera", "NEEDS_CAMERA"],
  ["TBCE_Timer", "NEEDS_TIMERS"],
  ["TBCE_Tween", "NEEDS_TWEENS"],
  ["TBCE_Thread", "NEEDS_THREADS"],
  ["TBCE_Particle", "NEEDS_PARTICLES"],
  ["TBCE_Projectile", "NEEDS_PROJECTILES"],
  ["TBCE_Pathfind", "NEEDS_PATHFINDING"],
  ["TBCE_Array", "NEEDS_ARRAYS"],
  ["TBCE_Physics", "NEEDS_PHYSICS"],
  // Actor fields that only exist with physics (TBCE_Actor.h).
  ["TBCE_ActorGetVelocity", "NEEDS_PHYSICS"],
  ["TBCE_ActorSetVelocity", "NEEDS_PHYSICS"],
  ["TBCE_ActorInvertVelocity", "NEEDS_PHYSICS"],
  ["TBCE_ActorGetAcceleration", "NEEDS_PHYSICS"],
  ["TBCE_ActorSetAcceleration", "NEEDS_PHYSICS"],
  ["TBCE_PaletteCycle", "NEEDS_PALETTE_CYCLE"],
  ["TBCE_LineWave", "NEEDS_LINE_WAVE"],
];

// Blank out comments, string and char literals (keeps newlines).
function stripNonCode(code) {
  return code.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, (m) => m.replace(/[^\n]/g, " "));
}

// Returns the sorted list of NEEDS_* names (without the TBCE_ prefix).
function usedModules(code) {
  const names = stripNonCode(code).match(/\bTBCE_[A-Za-z0-9_]+/g) || [];
  const found = new Set();
  for (const name of names) {
    for (const [prefix, define] of PREFIXES) if (name.startsWith(prefix)) found.add(define);
  }
  return [...found].sort();
}

module.exports = { usedModules, stripNonCode };
