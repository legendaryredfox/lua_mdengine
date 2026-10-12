// Binding table: Lua dotted name -> C call.
//   c       C function name
//   format  optional printf-like template, args substituted by position ($1, $2)
//   params  list of "int" | "bool"
//   returns "void" | "int" | "bool"
// Only add entries whose C side was seen in the engine sources.
const bindings = {
  // TBCE_LogParam(fmt, value) is used by the engine HAL (TBCE_Hal.c).
  log: {
    format: 'TBCE_LogParam("%d", $1)',
    params: ["int"],
    returns: "void",
  },
};

module.exports = { bindings };
