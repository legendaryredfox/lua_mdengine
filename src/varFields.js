// Variable slots shared by the Lua and C events: pick an engine variable in
// the editor, use it by name in the script (v1..v8, ints). The build maps
// variable ids to C indexes, so the event asks helpers.variableAccess for the
// C lvalue (which also registers the usage).
const VAR_SLOTS = ["v1", "v2", "v3", "v4", "v5", "v6", "v7", "v8"];

const varFields = (lang) =>
  VAR_SLOTS.map((key) => ({
    key,
    label: `${lang} variable ${key}`,
    description: `Engine variable that ${lang} code reads and writes as '${key}'`,
    type: "variable",
    defaultValue: "LAST_VARIABLE",
    width: "50%",
  }));

// Resolver for transpile()/substituteVars(): name -> C lvalue, or null.
const resolver = (input, variableAccess) => (name) =>
  VAR_SLOTS.includes(name) && input[name] ? variableAccess(input[name]) : null;

module.exports = { VAR_SLOTS, varFields, resolver };
