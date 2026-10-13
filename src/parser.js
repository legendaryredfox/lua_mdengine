const luaparse = require("luaparse");

// Parse Lua source into an AST with line info.
// Returns { ast } or { error: { line, message } }. Never throws.
function parse(code) {
  try {
    const ast = luaparse.parse(code, {
      luaVersion: "5.3",
      locations: true,
      ranges: true,
      comments: false,
    });
    return { ast };
  } catch (e) {
    return {
      error: {
        line: typeof e.line === "number" ? e.line : 0,
        message: String(e.message).replace(/^\[\d+:\d+\]\s*/, ""),
      },
    };
  }
}

module.exports = { parse };
