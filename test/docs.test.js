const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { generate } = require("../tools/gen-api");

test("docs/LUA-API.md is up to date (run npm run docs)", () => {
  const file = path.join(__dirname, "../docs/LUA-API.md");
  assert.ok(fs.existsSync(file), "run npm run docs");
  assert.strictEqual(fs.readFileSync(file, "utf8"), generate());
});
