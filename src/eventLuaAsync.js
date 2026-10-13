const { createLuaEvent } = require("./luaEvent");

module.exports = createLuaEvent({ id: "PLUGIN_LUA_SCRIPT_ASYNC", name: "Lua Script (can wait)", canWait: true });
