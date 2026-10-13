const { createLuaEvent } = require("./luaEvent");

module.exports = createLuaEvent({ id: "PLUGIN_LUA_SCRIPT", name: "Lua Script", canWait: false });
