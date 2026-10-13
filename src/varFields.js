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

// Actor handles: `self` is the script owner, a1..a4 are pickers.
const ACTOR_SLOTS = ["a1", "a2", "a3", "a4"];

const actorFields = (lang) =>
  ACTOR_SLOTS.map((key) => ({
    key,
    label: `${lang} actor ${key}`,
    description: `Actor that ${lang} code names '${key}' (self is always the script owner)`,
    type: "actor",
    defaultValue: "$self$",
    width: "50%",
  }));

// name -> C expression via helpers.actorExpression (which also makes the build
// declare the pointer in the function prologue, for sync and async scripts).
const actorResolver = (input, actorExpression) => (name) => {
  if (name === "self") return actorExpression("$self$");
  return ACTOR_SLOTS.includes(name) && input[name] ? actorExpression(input[name]) : null;
};

// One scene picker, Lua name `s1`. The field key must be exactly `sceneId`:
// the build only registers scene references (and turns them into script
// parameters) for that key; any other key silently resolves to scene 0.
const SCENE_SLOTS = ["s1"];

const sceneFields = (lang) => [
  {
    key: "sceneId",
    label: `${lang} scene s1`,
    description: `Scene that ${lang} code names 's1' (scene.change(s1))`,
    type: "scene",
    defaultValue: "LAST_SCENE",
    width: "50%",
  },
];

const sceneResolver = (input) => (name) => name === "s1" && !!input.sceneId;

module.exports = {
  SCENE_SLOTS, sceneFields, sceneResolver, VAR_SLOTS, varFields, resolver, ACTOR_SLOTS, actorFields, actorResolver };
