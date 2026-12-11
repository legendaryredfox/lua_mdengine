// Lua AST (typed subset) to C lines.
// Types: "int" (s16) and "bool". Lua treats 0 as true, so conditions and
// and/or/not operands must be bool: anything else is a compile error.

const INT_MIN = -32768;
const INT_MAX = 32767;
const FIX_MIN = INT_MIN;
const FIX_MAX = INT_MAX;
const FIX_SHIFT = 8; // ff16: 8.8 fixed point in an s16 (range -128..127.996, step 1/256)
const CTYPE = { int: "s16", bool: "bool", fix: "s16" };

// Marker line the event turns into the engine's wait helper call.
const WAIT_MARK = "//@wait ";
const WAIT_NAMES = new Set(["wait", "wait_seconds"]);
const BLOCKING = new Set(["actor.move_to", "camera.scroll_to", "camera.shake_for"]);
// Marker line for an engine helper call made by the event: JSON {fn, ...}.
const CALL_MARK = "//@call ";

// Does this AST subtree call wait() (outside nested function bodies)?
function containsWait(_emitter, node) {
  if (Array.isArray(node)) return node.some((n) => containsWait(_emitter, n));
  if (!node || typeof node !== "object") return false;
  if (node.type === "FunctionDeclaration" || node.type === "FunctionExpression") return false;
  if (node.type === "CallStatement" && node.expression.type === "CallExpression") {
    const b = node.expression.base;
    if (b.type === "Identifier" && WAIT_NAMES.has(b.name)) return true;
    // Blocking engine calls (actor.move_to) suspend the script like a wait.
    if (b.type === "MemberExpression" && b.base.type === "Identifier" && b.indexer === "." &&
        BLOCKING.has(`${b.base.name}.${b.identifier.name}`)) return true;
  }
  for (const key of Object.keys(node)) {
    if (key === "loc" || key === "range") continue;
    if (containsWait(_emitter, node[key])) return true;
  }
  return false;
}

// Does this AST subtree mention the identifier `name`?
function mentions(node, name) {
  if (Array.isArray(node)) return node.some((n) => mentions(n, name));
  if (!node || typeof node !== "object") return false;
  if (node.type === "Identifier" && node.name === name) return true;
  if (node.type === "MemberExpression") return mentions(node.base, name);
  return Object.keys(node).some((k) => k !== "loc" && k !== "range" && mentions(node[k], name));
}

// Does this function body return a value (nested function bodies aside)?
function returnsValue(node) {
  if (Array.isArray(node)) return node.some(returnsValue);
  if (!node || typeof node !== "object") return false;
  if (node.type === "FunctionDeclaration" || node.type === "FunctionExpression") return false;
  if (node.type === "ReturnStatement") return node.arguments.length > 0;
  return Object.keys(node).some((k) => k !== "loc" && k !== "range" && returnsValue(node[k]));
}

// Limit on local function calls expanded in one script (see inlineCall).
const MAX_INLINE = 500;
// Calls a recursive function can have in progress (frames of its stack).
const MAX_DEPTH = 32;
// Values that fit a scratch s16.
const SCALAR = new Set(["int", "bool", "fix"]);

// E is a hex digit: hex floats are told by "." or a "p" exponent.
const { directiveLines } = require("./cdecl");

const isFloatRaw = (raw) => (/^0[xX]/.test(raw) ? /[.pP]/.test(raw) : /[.eE]/.test(raw));

const ARITH = { "+": "+", "-": "-", "*": "*" };
const COMPARE = { "<": "<", "<=": "<=", ">": ">", ">=": ">=", "==": "==", "~=": "!=" };
const BITWISE = { "&": "&", "|": "|", "~": "^", "<<": "<<", ">>": ">>" };

class Emitter {
  constructor(bindings, opts = {}) {
    this.bindings = bindings;
    // opts.globals(name) -> C lvalue string for a named engine variable, or null.
    this.globals = opts.globals || (() => null);
    // opts.actors(name) -> C expression of an actor pointer, or null.
    this.actors = opts.actors || (() => null);
    this.constants = opts.constants || {};
    // opts.scenes(name) -> true when scene picker `name` (s1, s2) has a scene.
    this.scenes = opts.scenes || (() => false);
    this.source = opts.source || "";
    this.validateBody = opts.validateBody || (() => []);
    this.diagnostics = [];
    this.lines = [];
    this.depth = 0;
    this.scopes = [];
    this.uid = 0;
    // Unique C name suffix. opts.prefix keeps names distinct when several Lua
    // events share one C function (needed once locals become static).
    this.prefix = opts.prefix || "";
    // C labels belong to the whole C function, not to a block: several Lua
    // events in one script need distinct ones.
    this.labelPrefix = opts.labelPrefix || "";
    // Suspend mode: the script has wait() calls. Each becomes a marker line
    // (WAIT_MARK + frames) that the event replaces with the engine's wait
    // helper; locals become static so they survive the callback returning.
    this.suspend = false;
    this.waits = 0;
    this.globalCache = new Map();
    this.protos = new Set(); // extern prototypes of called user C functions
    this.requires = new Set(); // engine feature macros used by bound calls
    this.fns = []; // stack of functions being emitted
    // Scratch s16 names of the script or function body being emitted, declared
    // at its top by tempDecl().
    this.temps = [];
    this.tempUid = 0;
    this.inlined = 0; // local function calls expanded so far
    // Recursive function expansion being emitted (see recursiveBody), or null.
    this.machine = null;
  }

  tag() {
    return `${this.prefix}${++this.uid}`;
  }

  // A scratch s16 for the current script or function body. The leading
  // underscore with no name part cannot clash with declare() names.
  temp() {
    const name = `_t${this.prefix}${++this.tempUid}`;
    this.temps.push(name);
    return name;
  }

  tempDecl() {
    return this.temps.length ? ["  ".repeat(this.depth) + `s16 ${this.temps.join(", ")};`] : [];
  }

  // -- diagnostics --------------------------------------------------------

  error(node, message) {
    this.diagnostics.push({
      severity: "error",
      line: node && node.loc ? node.loc.start.line : 0,
      message,
    });
  }

  warn(node, message) {
    this.diagnostics.push({
      severity: "warning",
      line: node && node.loc ? node.loc.start.line : 0,
      message,
    });
  }

  // -- output -------------------------------------------------------------

  out(text) {
    this.lines.push("  ".repeat(this.depth) + text);
  }

  block(fn) {
    this.out("{");
    this.depth++;
    this.scopes.push(new Map());
    fn();
    this.scopes.pop();
    this.depth--;
    this.out("}");
  }

  // -- scopes -------------------------------------------------------------

  declare(node, name, type) {
    const cname = `${name}_${this.tag()}`;
    this.scopes[this.scopes.length - 1].set(name, { cname, type });
    return cname;
  }

  // C local `cname` set to `code`. Inside a recursive function it is declared
  // at the top of the expansion instead, so that a call can save and restore
  // it from anywhere in the body.
  define(ctype, cname, code) {
    if (!this.machine) return this.out(`${ctype} ${cname} = ${code};`);
    this.machine.decls.push({ ctype, cname });
    this.out(`${cname} = ${code};`);
  }

  lookup(name) {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const v = this.scopes[i].get(name);
      if (v) return v;
    }
    return null;
  }

  // -- entry --------------------------------------------------------------

  run(chunk) {
    this.suspend = containsWait(this, chunk.body);
    this.scopes.push(new Map());
    this.statements(chunk.body);
    this.scopes.pop();
    this.lines.unshift(...this.protos, ...this.tempDecl());
    return { lines: this.lines, diagnostics: this.diagnostics, requires: [...this.requires], waits: this.waits };
  }

  // Compile-time integer literal argument (optionally negated), or null + error.
  // Body source of an anonymous `function() ... end` handler argument, checked
  // as its own script. Returns the Lua text or null (error reported).
  handlerBody(node, what) {
    if (!node || node.type !== "FunctionDeclaration" || node.identifier || node.isLocal) {
      this.error(node || {}, `${what} needs a function() ... end as its last argument`);
      return null;
    }
    if (node.parameters.length) {
      this.error(node, `${what} handler cannot have parameters`);
      return null;
    }
    const body = node.body;
    if (!body.length) return "";
    // The handler is its own script: it carries the --@c declarations along.
    const decls = directiveLines(this.source);
    const head = decls.length ? decls.join("\n") + "\n" : "";
    const text = head + this.source.slice(body[0].range[0], body[body.length - 1].range[1]);
    const first = body[0].loc.start.line - decls.length;
    for (const d of this.validateBody(text)) {
      this.diagnostics.push({ ...d, line: (d.line || 1) + first - 1, message: `in ${what} handler: ${d.message}` });
    }
    return text;
  }

  literalArg(node, what) {
    let n = node;
    let sign = 1;
    if (n.type === "UnaryExpression" && n.operator === "-") {
      sign = -1;
      n = n.argument;
    }
    if (n.type !== "NumericLiteral" || isFloatRaw(n.raw)) {
      this.error(node, `${what} must be an integer literal`);
      return null;
    }
    return sign * n.value;
  }

  // wait(n) as a statement (not shadowed by a local of that name).
  isWait(st) {
    return (
      st.type === "CallStatement" &&
      st.expression.type === "CallExpression" &&
      st.expression.base.type === "Identifier" &&
      WAIT_NAMES.has(st.expression.base.name) &&
      !this.lookup(st.expression.base.name)
    );
  }

  waitStatement(s) {
    const name = s.expression.base.name;
    const a = s.expression.arguments;
    if (this.fns.length) return this.error(s, `${name}() cannot be used inside a function`);
    const num = a.length === 1 && a[0].type === "NumericLiteral" ? a[0] : null;
    if (name === "wait") {
      if (!num || isFloatRaw(num.raw) || num.value < 0 || num.value > 3600) {
        return this.error(s, "wait() takes one integer literal, the number of frames (0..3600)");
      }
      this.waits++;
      return this.out(`${WAIT_MARK}${num.value}`);
    }
    if (!num || num.value < 0 || num.value > 60) {
      return this.error(s, "wait_seconds() takes one number literal, 0..60 seconds (e.g. 0.5)");
    }
    this.waits++;
    // Plain decimal: String(1e-7) would be "1e-7", which the event does not read.
    this.out(`${WAIT_MARK}${Number(num.value.toFixed(4))}s`);
  }

  statements(list) {
    for (const s of list) this.statement(s);
  }

  // -- statements ---------------------------------------------------------

  statement(s) {
    switch (s.type) {
      case "LocalStatement":
        return this.localStatement(s);
      case "AssignmentStatement":
        return this.assignment(s);
      case "CallStatement":
        return this.isWait(s) ? this.waitStatement(s) : this.callStatement(s);
      case "IfStatement":
        return this.ifStatement(s);
      case "WhileStatement":
        return this.whileStatement(s);
      case "FunctionDeclaration":
        return this.functionDeclaration(s);
      case "ReturnStatement":
        return this.returnStatement(s);
      case "RepeatStatement":
        return this.repeatStatement(s);
      case "ForNumericStatement":
        return this.forNumeric(s);
      case "DoStatement":
        return this.block(() => this.statements(s.body));
      case "BreakStatement":
        return this.out("break;");
      default:
        this.error(s, `unsupported statement: ${s.type}`);
    }
  }

  localStatement(s) {
    if (s.variables.length !== s.init.length) {
      return this.error(s, "local needs exactly one initial value per variable");
    }
    // Evaluate all initializers before declaring (Lua scoping).
    const inits = this.exprs(s.init);
    s.variables.forEach((v, i) => {
      const { code, type } = inits[i];
      if (!type) return;
      if (type === "actor" || type === "scene") {
        return this.error(v, `${type}s cannot be stored in variables; pass the handle directly`);
      }
      const cname = this.declare(v, v.name, type);
      if (this.suspend && !this.fns.length) {
        // Must survive the callback returning at a wait: static storage.
        this.out(`static ${CTYPE[type]} ${cname};`);
        this.out(`${cname} = ${code};`);
      } else {
        this.define(CTYPE[type], cname, code);
      }
    });
  }

  // Assignment target -> { code, type } or null (error reported).
  target(t) {
    if (t.type !== "Identifier") {
      this.error(t, "can only assign to a local or engine variable");
      return null;
    }
    const v = this.lookup(t.name) || this.global(t.name);
    if (!v) {
      this.error(t, `unknown variable '${t.name}' (declare with local)`);
      return null;
    }
    if (v.fn) {
      this.error(t, `'${t.name}' is a function, not a variable`);
      return null;
    }
    return { code: v.cname, type: v.type, name: t.name, engine: v.engine };
  }

  // Returns false (after reporting) when value cannot be stored in target.
  storable(node, tgt, val) {
    if (tgt.type === val.type || this.coerce(val, tgt.type)) return true;
    if (tgt.name && !tgt.engine) {
      this.error(node, `type mismatch: '${tgt.name}' is ${tgt.type}, value is ${val.type}`);
    } else {
      this.error(node, `engine variable '${tgt.engine}' holds integers (use math.floor on fixed point)`);
    }
    return false;
  }

  assignment(s) {
    if (s.variables.length !== s.init.length) {
      return this.error(s, "assignment needs exactly one value per target");
    }
    const targets = s.variables.map((t) => this.target(t));
    const values = this.exprs(s.init);
    if (targets.some((t) => !t) || values.some((v) => !v.type)) return;
    if (!targets.every((t, i) => this.storable(s, t, values[i]))) return;
    values.forEach((v, i) => (values[i] = this.coerce(v, targets[i].type)));
    if (targets.length === 1) return this.out(`${targets[0].code} = ${values[0].code};`);
    // Lua evaluates every value before assigning: go through temporaries.
    this.out("{");
    this.depth++;
    const temps = values.map((v, i) => {
      const tmp = `t${this.tag()}`;
      this.out(`${CTYPE[v.type]} ${tmp} = ${v.code};`);
      return tmp;
    });
    targets.forEach((t, i) => this.out(`${t.code} = ${temps[i]};`));
    this.depth--;
    this.out("}");
  }

  // local function f(a, b) ... end. Standard C has no nested functions and the
  // engine gives events no place for file scope code, so a call expands the
  // body at the call site (inlineCall). A function that calls itself expands
  // to a loop with its own stack (recursiveBody). Parameters are ints. Return
  // type comes from the first `return`; a function that returns a value must
  // end with `return`.
  functionDeclaration(s) {
    if (!s.isLocal || !s.identifier || s.identifier.type !== "Identifier") {
      return this.error(s, "only 'local function name(...)' is supported");
    }
    if (s.parameters.some((p) => p.type !== "Identifier")) {
      return this.error(s, "varargs are not supported");
    }
    const name = s.identifier.name;
    const fn = { name, node: s, ret: undefined, done: false, arity: s.parameters.length };
    fn.recursive = mentions(s.body, name);
    // Known before the body: a recursive call can come before any return.
    if (!returnsValue(s.body)) fn.ret = "void";
    // What the body can see: names declared later must not leak in.
    fn.scopes = this.scopes.map((m) => new Map(m));
    if (fn.recursive) fn.scopes[fn.scopes.length - 1].set(name, { cname: name, fn });
    // Emit once and throw the C away: finds the return type and reports errors
    // even if the function is never called.
    const saved = { lines: this.lines, uid: this.uid, temps: this.temps, tempUid: this.tempUid, inlined: this.inlined, waits: this.waits };
    const m = this.machine;
    const mark = m && { decls: m.decls.length, calls: m.calls.length, width: m.width };
    this.lines = [];
    this.temps = [];
    const zeros = s.parameters.map(() => "0");
    if (fn.recursive) this.recursiveBody(fn, "", zeros);
    else this.inlineBody(fn, { fn, label: "", result: "_" }, zeros);
    Object.assign(this, saved);
    if (m) {
      m.decls.length = mark.decls;
      m.calls.length = mark.calls;
      m.width = mark.width;
    }
    this.checkReturns(s, fn);
    fn.done = true;
    this.scopes[this.scopes.length - 1].set(name, { cname: name, fn });
  }

  checkReturns(s, fn) {
    const last = s.body[s.body.length - 1];
    if (fn.ret && fn.ret !== "void" && (!last || last.type !== "ReturnStatement")) {
      this.error(s, `function '${fn.name}' returns a value, so its last statement must be a return`);
    }
  }

  // Parameters the body never reads: `(void)p;` keeps -Wunused quiet.
  unusedParams(fn, cparams) {
    fn.node.parameters.forEach((p, i) => {
      if (!mentions(fn.node.body, p.name)) this.out(`(void)${cparams[i]};`);
    });
  }

  // Emit fn's body as a block. site: { fn, label, result, discard, jumped }.
  inlineBody(fn, site, args) {
    const s = fn.node;
    const scopes = this.scopes;
    this.scopes = [...fn.scopes, new Map()];
    site.last = s.body[s.body.length - 1];
    this.fns.push(site);
    this.out("{");
    this.depth++;
    const cparams = s.parameters.map((p, i) => {
      const c = this.declare(p, p.name, "int");
      this.define("s16", c, args[i]);
      return c;
    });
    this.unusedParams(fn, cparams);
    this.statements(s.body);
    this.depth--;
    this.out("}");
    this.fns.pop();
    this.scopes = scopes;
    // Target of the returns that are not the last statement.
    if (site.jumped) this.out(`${site.label}:;`);
  }

  // A recursive function, expanded at a call from outside it, as a loop in
  // standard C. A call from inside the body saves every local of the body (all
  // declared at the top, see define) and a return point on an array stack,
  // sets the parameters and jumps back to the start; a return jumps to the end,
  // which pops a frame and jumps back to its return point, or leaves when the
  // stack is empty. result: temporary that receives the value, or "".
  recursiveBody(fn, result, args) {
    const s = fn.node;
    const n = this.tag();
    const stem = `${fn.name}_${this.labelPrefix}${n}`;
    const m = {
      fn, machine: true, decls: [], temps: [], calls: [], width: 1,
      sp: `sp${n}`, stack: `stack${n}`, ret: `ret${n}`,
      start: `${stem}_start`, end: `${stem}_end`, stem,
      last: s.body[s.body.length - 1],
    };
    const outer = { scopes: this.scopes, machine: this.machine, temps: this.temps, lines: this.lines, depth: this.depth };
    this.scopes = [...fn.scopes, new Map()];
    this.machine = m;
    this.temps = m.temps;
    this.lines = [];
    this.depth = outer.depth + 1;
    this.fns.push(m);
    m.params = s.parameters.map((p) => this.declare(p, p.name, "int"));
    m.decls.push(...m.params.map((cname) => ({ ctype: "s16", cname })));
    this.statements(s.body);
    this.fns.pop();
    const body = this.lines;
    Object.assign(this, outer);

    const recurses = m.calls.length > 0;
    const value = fn.ret && fn.ret !== "void";
    this.out("{");
    this.depth++;
    if (recurses) {
      this.out(`s16 ${m.stack}[${MAX_DEPTH}][${m.width}];`);
      this.out(`s16 ${m.sp} = 0;`);
    }
    if (value) this.out(`${CTYPE[fn.ret]} ${m.ret} = 0;`);
    const byType = new Map();
    for (const d of m.decls) byType.set(d.ctype, [...(byType.get(d.ctype) || []), d.cname]);
    // Set to 0: a call saves locals that may not be assigned yet.
    if (m.temps.length) byType.set("s16", [...(byType.get("s16") || []), ...m.temps]);
    for (const [ctype, names] of byType) this.out(`${ctype} ${names.map((c) => `${c} = 0`).join(", ")};`);
    m.params.forEach((c, i) => this.out(`${c} = ${args[i]};`));
    this.unusedParams(fn, m.params);
    if (recurses) this.out(`${m.start}:;`);
    this.lines.push(...body);
    if (m.jumped) this.out(`${m.end}:;`);
    if (recurses) {
      this.out(`if (${m.sp} > 0) {`);
      this.out(`  ${m.sp}--;`);
      if (m.calls.length === 1) {
        this.out(`  goto ${m.calls[0]};`);
      } else {
        this.out(`  switch (${m.stack}[${m.sp}][0]) {`);
        m.calls.forEach((label, i) => this.out(`    case ${i + 1}: goto ${label};`));
        this.out("  }");
      }
      this.out("}");
    }
    if (result) this.out(`${result} = ${m.ret};`);
    else if (value) this.out(`(void)${m.ret};`);
    this.depth--;
    this.out("}");
  }

  // Call of fn from inside its own body (m: its expansion). Arguments are
  // already evaluated; the result is a temporary (or nothing).
  recursiveCall(m, args, discard) {
    const fn = m.fn;
    // Arguments read the parameters they replace: go through temporaries.
    const vals = args.length > 1
      ? args.map((a) => {
          if (/^-?\d+$/.test(a)) return a;
          const t = this.temp();
          this.out(`${t} = ${a};`);
          return t;
        })
      : args;
    const label = `${m.stem}_back${m.calls.length + 1}`;
    m.calls.push(label);
    const saved = [...m.decls, ...m.temps.map((cname) => ({ ctype: "s16", cname }))];
    m.width = Math.max(m.width, saved.length + 1);
    const slot = (i) => `${m.stack}[${m.sp}][${i}]`;
    this.out(`if (${m.sp} < ${MAX_DEPTH}) {`);
    this.depth++;
    this.out(`${slot(0)} = ${m.calls.length};`);
    saved.forEach((d, i) => this.out(`${slot(i + 1)} = ${d.ctype === "s16" ? "" : "(s16)"}${d.cname};`));
    this.out(`${m.sp}++;`);
    m.params.forEach((c, i) => this.out(`${c} = ${vals[i]};`));
    this.out(`goto ${m.start};`);
    this.depth--;
    this.out(`${label}:;`);
    this.depth++;
    saved.forEach((d, i) => this.out(`${d.cname} = ${slot(i + 1)};`));
    this.depth--;
    const type = fn.ret || "void";
    if (type === "void") {
      this.out("}");
      return { code: "", type, name: fn.name };
    }
    // Too deep: the call is skipped and gives 0 (false).
    this.out(`} else ${m.ret} = 0;`);
    if (discard) return { code: "", type, name: fn.name };
    const t = this.temp();
    this.out(`${t} = ${m.ret};`);
    return { code: t, type, name: fn.name };
  }

  // Expand a call before the statement being built; its value is a temporary.
  inlineCall(e, fn, args, discard) {
    const type = fn.ret || "void";
    if (++this.inlined > MAX_INLINE) {
      if (!this.inlineLimit) {
        this.error(e, `too many local function calls (each one is expanded in place, limit ${MAX_INLINE})`);
        this.inlineLimit = this.diagnostics[this.diagnostics.length - 1];
      }
      return null;
    }
    const result = type === "void" || discard ? "" : this.temp();
    const reported = this.diagnostics.length; // already reported at the declaration
    if (fn.recursive) {
      this.recursiveBody(fn, result, args);
    } else {
      const site = { fn, discard, result, label: `${fn.name}_end_${this.labelPrefix}${this.tag()}`, inline: true };
      this.inlineBody(fn, site, args);
    }
    this.diagnostics.length = reported;
    // The limit error may come from a call nested in this one: keep it.
    if (this.inlineLimit && !this.diagnostics.includes(this.inlineLimit)) this.diagnostics.push(this.inlineLimit);
    return { code: result, type, name: fn.name };
  }

  returnStatement(s) {
    const site = this.fns[this.fns.length - 1];
    if (!site) return this.error(s, "return is only supported inside a function");
    const fn = site.fn;
    if (s.arguments.length > 1) return this.error(s, "return takes at most one value");
    let type = "void";
    let code = "";
    if (s.arguments.length === 1) {
      const r = this.expr(s.arguments[0]);
      if (!r.type) return;
      type = r.type;
      code = ` ${r.code}`;
      if (fn.ret === "fix" && type === "int") {
        type = "fix";
        code = ` ${this.toFix(r).code}`;
      }
    }
    if (fn.ret === undefined) fn.ret = type;
    else if (fn.ret !== type) {
      return this.error(s, `function '${fn.name}' returns ${fn.ret} elsewhere, ${type} here`);
    }
    if (site.machine) {
      if (code) this.out(`${site.ret} =${code};`);
      if (s !== site.last) {
        site.jumped = true;
        this.out(`goto ${site.end};`);
      }
      return;
    }
    if (code && !site.discard) this.out(`${site.result} =${code};`);
    else if (!/^( -?\w+)?$/.test(code)) this.out(`(void)(${code.trim()});`);
    if (s !== site.last) {
      site.jumped = true;
      this.out(`goto ${site.label};`);
    }
  }

  callStatement(s) {
    const r = this.call(s.expression, true);
    if (!r) return;
    if (r.marker) return this.out(`${CALL_MARK}${JSON.stringify(r.marker)}`);
    // Engine module compiled out unless the project enables it: fail the C
    // build with a clear message instead of an implicit declaration error.
    if (r.requires) {
      this.requires.add(r.requires);
      this.out(`#ifndef ${r.requires}`);
      this.out(`#error "${r.name}() needs ${r.requires}; enable that engine feature in the project"`);
      this.out("#endif");
    }
    if (r.code) this.out(`${r.code};`);
  }

  cond(node) {
    const { code, type } = this.expr(node);
    if (type && type !== "bool") {
      this.error(
        node,
        "condition must be boolean (Lua treats 0 as true); compare explicitly, e.g. x ~= 0"
      );
      return null;
    }
    return unwrap(code);
  }

  ifStatement(s) {
    let nested = 0;
    s.clauses.forEach((clause, i) => {
      if (clause.type === "ElseClause") {
        this.out("else {");
      } else {
        const [c, before] = this.capture(() => this.cond(clause.condition) || "0", i > 0);
        if (before.length) {
          // The condition needs statements first: no C `else if` for that.
          this.out("else {");
          this.lines.push(...before);
          this.depth++;
          nested++;
        }
        this.out(`${i === 0 || before.length ? "if" : "else if"} (${c}) {`);
      }
      this.depth++;
      this.scopes.push(new Map());
      this.statements(clause.body);
      this.scopes.pop();
      this.depth--;
      this.out("}");
    });
    while (nested--) {
      this.depth--;
      this.out("}");
    }
  }

  whileStatement(s) {
    const [c, before] = this.capture(() => this.cond(s.condition) || "0");
    if (before.length) {
      this.out("while (1) {");
      this.lines.push(...before);
      this.out(`  if (!(${c})) break;`);
    } else this.out(`while (${c}) {`);
    this.depth++;
    this.scopes.push(new Map());
    this.statements(s.body);
    this.scopes.pop();
    this.depth--;
    this.out("}");
  }

  // Lua: the until condition sees the body's locals, so it is emitted inside
  // the body scope as a trailing break.
  repeatStatement(s) {
    this.out("do {");
    this.depth++;
    this.scopes.push(new Map());
    this.statements(s.body);
    const c = this.cond(s.condition) || "0";
    this.out(`if (${c}) break;`);
    this.scopes.pop();
    this.depth--;
    this.out("} while (1);");
  }

  forNumeric(s) {
    const [start, limit] = this.exprs([s.start, s.end]);
    for (const [e, r] of [[s.start, start], [s.end, limit]]) {
      if (r.type && r.type !== "int") this.error(e, "for bounds must be integers");
    }
    let step = 1;
    if (s.step) {
      if (s.step.type === "NumericLiteral") step = s.step.value;
      else if (
        s.step.type === "UnaryExpression" &&
        s.step.operator === "-" &&
        s.step.argument.type === "NumericLiteral"
      ) step = -s.step.argument.value;
      else this.error(s.step, "for step must be an integer literal");
      if (step === 0 || !Number.isInteger(step)) this.error(s.step, "for step must be a non-zero integer");
    }
    if (!start.type || !limit.type) return;
    const n = this.tag();
    const cmp = step > 0 ? "<=" : ">=";
    // A wait inside the loop: counters and loop variable must be static so
    // they survive the callback returning, and the loop is entered by goto.
    const suspending = this.suspend && !this.fns.length && containsWait(this, s.body);
    // s32 counter so a limit of 32767 cannot wrap.
    if (suspending) {
      this.out("{");
      this.depth++;
      this.out(`static s32 i${n}; static s32 lim${n};`);
      this.out(`i${n} = ${start.code}; lim${n} = ${limit.code};`);
      this.out(`for (; i${n} ${cmp} lim${n}; i${n} += ${step}) {`);
    } else if (this.machine) {
      this.machine.decls.push({ ctype: "s32", cname: `i${n}` }, { ctype: "s32", cname: `lim${n}` });
      this.out(`for (i${n} = ${start.code}, lim${n} = ${limit.code}; i${n} ${cmp} lim${n}; i${n} += ${step}) {`);
    } else {
      this.out(
        `for (s32 i${n} = ${start.code}, lim${n} = ${limit.code}; i${n} ${cmp} lim${n}; i${n} += ${step}) {`
      );
    }
    this.depth++;
    this.scopes.push(new Map());
    const cname = this.declare(s.variable, s.variable.name, "int");
    if (suspending) {
      this.out(`static s16 ${cname};`);
      this.out(`${cname} = (s16)i${n};`);
    } else {
      this.define("s16", cname, `(s16)i${n}`);
    }
    this.statements(s.body);
    this.scopes.pop();
    this.depth--;
    this.out("}");
    if (suspending) {
      this.depth--;
      this.out("}");
    }
  }

  // -- expressions --------------------------------------------------------
  // Evaluating an expression may emit statements (an expanded local function
  // call) ahead of the statement that uses the value.

  // Run fn, returning its result and the lines it emitted (one level deeper),
  // taken out of the output. With on = false the lines stay where they are.
  capture(fn, on = true) {
    if (!on) return [fn(), []];
    const mark = this.lines.length;
    this.depth++;
    const r = fn();
    this.depth--;
    return [r, this.lines.splice(mark)];
  }

  // Expressions evaluated left to right, even when a later one emits statements.
  exprs(nodes, keep = /^-?\d+$/) {
    const done = [];
    for (const n of nodes) {
      const mark = this.lines.length;
      const r = this.expr(n);
      if (this.lines.length > mark) {
        const spill = [];
        done.forEach((v, i) => {
          if (!SCALAR.has(v.type) || keep.test(v.code) || /^_t\w+$/.test(v.code)) return;
          const tmp = this.temp();
          spill.push("  ".repeat(this.depth) + `${tmp} = ${v.code};`);
          done[i] = { ...v, code: tmp };
        });
        this.lines.splice(mark, 0, ...spill);
      }
      done.push(r);
    }
    return done;
  }

  // Each returns { code, type } ; type null means an error was reported.

  expr(e) {
    switch (e.type) {
      case "NumericLiteral": {
        if (isFloatRaw(e.raw)) return this.fixLiteral(e, e.value);
        if (e.value < INT_MIN || e.value > INT_MAX) {
          this.error(e, `integer ${e.raw} does not fit in 16 bits (${INT_MIN}..${INT_MAX})`);
          return { code: "0", type: null };
        }
        return { code: String(e.value), type: "int" };
      }
      case "BooleanLiteral":
        return { code: e.value ? "1" : "0", type: "bool" };
      case "Identifier": {
        const v = this.lookup(e.name) || this.global(e.name);
        if (!v && this.constants[e.name]) return { code: this.constants[e.name], type: "int" };
        if (!v) {
          const actor = this.actor(e.name);
          if (actor) return { code: actor, type: "actor" };
          if (this.scenes(e.name)) return { code: e.name, type: "scene" };
        }
        if (!v) {
          this.error(e, `unknown variable '${e.name}'`);
          return { code: "0", type: null };
        }
        if (v.fn) {
          this.error(e, `'${e.name}' is a function; functions are not values (call it)`);
          return { code: "0", type: null };
        }
        return { code: v.cname, type: v.type };
      }
      case "IndexExpression":
        this.error(e, "tables and indexing are not supported");
        return { code: "0", type: null };
      case "UnaryExpression":
        return this.unary(e);
      case "BinaryExpression":
        return this.binary(e);
      case "LogicalExpression":
        return this.logical(e);
      case "CallExpression": {
        const r = this.call(e);
        if (r && r.type === "void") {
          this.error(e, "function returns no value");
          return { code: "0", type: null };
        }
        return r || { code: "0", type: null };
      }
      default:
        this.error(e, `unsupported expression: ${e.type}`);
        return { code: "0", type: null };
    }
  }

  // Actor handle (`self` or an actor picker): only valid as a call argument.
  actor(name) {
    if (!this.actorCache) this.actorCache = new Map();
    if (!this.actorCache.has(name)) this.actorCache.set(name, this.actors(name));
    return this.actorCache.get(name);
  }

  // Named engine variable (an event variable field): resolved by the host
  // through opts.globals, which returns the C lvalue. Always an int (s16).
  global(name) {
    if (!this.globalCache.has(name)) {
      const code = this.globals(name);
      this.globalCache.set(name, code ? { cname: code, type: "int", engine: name } : null);
    }
    return this.globalCache.get(name);
  }

  unary(e) {
    // Fold negative literals so -32768 is accepted and output stays readable.
    if (e.operator === "-" && e.argument.type === "NumericLiteral") {
      const arg = e.argument;
      if (isFloatRaw(arg.raw)) return this.fixLiteral(e, -arg.value);
      const v = -arg.value;
      if (v < INT_MIN || v > INT_MAX) {
        this.error(e, `integer -${arg.raw} does not fit in 16 bits (${INT_MIN}..${INT_MAX})`);
        return bad();
      }
      return { code: String(v), type: "int" };
    }
    const a = this.expr(e.argument);
    if (!a.type) return a;
    switch (e.operator) {
      case "-":
        // In 32 bits: -(-32768) overflows a 16 bit int (LLVM-MOS, SNES).
        if (a.type === "fix") return { code: `(s16)(-(s32)${a.code})`, type: "fix" };
        return this.need(e.argument, a, "int") ? { code: `(s16)(-(s32)${a.code})`, type: "int" } : bad();
      case "~":
        return this.need(e.argument, a, "int") ? { code: `(s16)(~${a.code})`, type: "int" } : bad();
      case "not":
        return this.need(e.argument, a, "bool") ? { code: `(!${a.code})`, type: "bool" } : bad();
      default:
        this.error(e, `unsupported operator: ${e.operator}`);
        return bad();
    }
  }

  // Fixed point literal -> raw 8.8 value (rounded to nearest step of 1/256).
  fixLiteral(node, value) {
    const raw = Math.round(value * (1 << FIX_SHIFT));
    if (!Number.isFinite(raw) || raw < FIX_MIN || raw > FIX_MAX) {
      this.error(node, `fixed point value out of range (${FIX_MIN / 256}..${FIX_MAX / 256})`);
      return bad();
    }
    return { code: String(raw), type: "fix" };
  }

  // int -> fix (Lua promotes int to float when mixed with a float).
  toFix(r) {
    if (r.type !== "int") return r;
    if (/^-?\d+$/.test(r.code)) {
      const raw = Number(r.code) * (1 << FIX_SHIFT);
      if (raw >= FIX_MIN && raw <= FIX_MAX) return { code: String(raw), type: "fix" };
    }
    // Multiply, not shift: shifting a negative value left is undefined in C.
    return { code: `(s16)((s32)${r.code} * ${1 << FIX_SHIFT})`, type: "fix" };
  }

  // Value r stored into a slot of type `type`: ints widen to fix, nothing else.
  coerce(r, type) {
    if (r.type === type) return r;
    if (type === "fix" && r.type === "int") return this.toFix(r);
    return null;
  }

  binary(e) {
    // Like Lua, a plain local on the left is read when the operator runs.
    const [l, r] = this.exprs([e.left, e.right], /^-?\w+$/);
    if (!l.type || !r.type) return bad();
    const op = e.operator;
    const numeric = (t) => t === "int" || t === "fix";
    const anyFix = l.type === "fix" || r.type === "fix";
    if (anyFix && (ARITH[op] || op === "/" || COMPARE[op])) {
      if (!numeric(l.type) || !numeric(r.type)) {
        if (COMPARE[op]) {
          this.error(e, `cannot compare ${l.type} with ${r.type}`);
        } else {
          this.error(e, `expected a number, got ${numeric(l.type) ? r.type : l.type}`);
        }
        return bad();
      }
      return this.fixBinary(e, op, l, r);
    }
    if (ARITH[op]) {
      if (!this.need(e.left, l, "int") || !this.need(e.right, r, "int")) return bad();
      // Lua wraps at 64 bits, C at 16: cast keeps results inside s16. The
      // operation runs in 32 bits: where int has 16 bits (LLVM-MOS) an s16
      // overflow would be undefined behaviour.
      return { code: `(s16)((s32)${l.code} ${ARITH[op]} ${r.code})`, type: "int" };
    }
    if (BITWISE[op] || op === "//" || op === "%") {
      for (const [n, v] of [[e.left, l], [e.right, r]]) {
        if (v.type === "fix") {
          this.error(n, `operator '${op}' needs integers, got a fixed point number`);
          return bad();
        }
      }
    }
    if (BITWISE[op]) {
      if (!this.need(e.left, l, "int") || !this.need(e.right, r, "int")) return bad();
      return { code: this.bitwise(op, l.code, r.code), type: "int" };
    }
    if (op === "//" || op === "%") {
      if (!this.need(e.left, l, "int") || !this.need(e.right, r, "int")) return bad();
      const code = this.floorOp(op, l.code, r.code);
      if (!code) {
        this.error(e, op === "%" ? "modulo by zero" : "division by zero");
        return bad();
      }
      return { code, type: "int" };
    }
    if (COMPARE[op]) {
      if (l.type !== r.type) {
        this.error(e, `cannot compare ${l.type} with ${r.type}`);
        return bad();
      }
      if (l.type === "bool" && op !== "==" && op !== "~=") {
        this.error(e, "booleans can only be compared with == and ~=");
        return bad();
      }
      return { code: `(${l.code} ${COMPARE[op]} ${r.code})`, type: "bool" };
    }
    if (op === "/") {
      // Lua's / is always float division: result is fixed point.
      return this.fixBinary(e, op, l, r);
    }
    if (op === "^") {
      this.error(e, "operator '^' is not supported (use repeated multiplication)");
      return bad();
    }
    this.error(e, `unsupported operator: ${op}`);
    return bad();
  }

  // Arithmetic and comparison where at least one side is fixed point, or
  // int / int (always fixed point in Lua). Raw values are 8.8 in an s16.
  fixBinary(e, op, l, r) {
    const lf = l.type === "fix";
    const rf = r.type === "fix";
    if (COMPARE[op]) {
      // The int side is widened in 32 bits: as an 8.8 s16 it would wrap
      // outside -128..127 (200 > 0.5 would be false).
      const lit = (v) => v.type === "int" && /^-?\d+$/.test(v.code);
      const over = (v) => lit(v) && (Number(v.code) * 256 > FIX_MAX || Number(v.code) * 256 < FIX_MIN);
      if (over(l) || over(r)) {
        // A literal out of the fixed point range: the result is known, and
        // clang rejects the comparison as always true or always false.
        const [fixSide, n, flip] = over(r) ? [l, Number(r.code), false] : [r, Number(l.code), true];
        const fixLess = n > 0; // the fixed point side is the smaller one
        const lessOp = flip ? { "<": ">", "<=": ">=", ">": "<", ">=": "<=" }[op] || op : op;
        const value = { "<": fixLess, "<=": fixLess, ">": !fixLess, ">=": !fixLess, "==": false, "~=": true }[lessOp];
        const keep = /^-?\w+$/.test(fixSide.code) ? "" : `(void)(${fixSide.code}), `;
        return { code: keep ? `(${keep}${value ? 1 : 0})` : value ? "1" : "0", type: "bool" };
      }
      const wide = (v) => (v.type === "fix" ? v.code : lit(v) ? this.toFix(v).code : `(s32)${v.code} * ${1 << FIX_SHIFT}`);
      return { code: `(${wide(l)} ${COMPARE[op]} ${wide(r)})`, type: "bool" };
    }
    if (op === "+" || op === "-") {
      const a = this.toFix(l);
      const b = this.toFix(r);
      return { code: `(s16)((s32)${a.code} ${op} ${b.code})`, type: "fix" };
    }
    if (op === "*") {
      // fix * int keeps the scale: no shift needed.
      if (lf && rf) return { code: `(s16)(((s32)${l.code} * ${r.code}) >> ${FIX_SHIFT})`, type: "fix" };
      return { code: `(s16)((s32)${l.code} * ${r.code})`, type: "fix" };
    }
    // "/": result raw = (l / r) * 256, computed in 32 bits.
    const scale = lf && !rf ? 1 : !lf && rf ? 1 << (2 * FIX_SHIFT) : 1 << FIX_SHIFT;
    const mul = scale === 1 ? "" : ` * ${scale}`;
    if (/^-?\d+$/.test(r.code)) {
      if (Number(r.code) === 0) {
        this.error(e, "division by zero");
        return bad();
      }
      return { code: `(s16)((s32)${l.code}${mul} / ${r.code})`, type: "fix" };
    }
    // A zero divisor would trap on the 68000. Lua gives inf, -inf or nan:
    // saturate instead (0 for 0 / 0).
    const x = this.temp();
    const y = this.temp();
    return {
      code: `(${x} = ${l.code}, ${y} = ${r.code}, ${y} != 0 ? (s16)((s32)${x}${mul} / ${y}) : ${x} > 0 ? ${FIX_MAX} : ${x} < 0 ? ${FIX_MIN} : 0)`,
      type: "fix",
    };
  }

  logical(e) {
    const l = this.expr(e.left);
    const [r, before] = this.capture(() => this.expr(e.right));
    if (!l.type || !r.type) return bad();
    if (!this.need(e.left, l, "bool") || !this.need(e.right, r, "bool")) return bad();
    if (before.length) {
      // Short circuit: the right side's statements only run when needed.
      const t = this.temp();
      this.out(`${t} = ${l.code};`);
      this.out(`if (${e.operator === "and" ? "" : "!"}${t}) {`);
      this.lines.push(...before);
      this.out(`  ${t} = ${r.code};`);
      this.out("}");
      return { code: t, type: "bool" };
    }
    return { code: `(${l.code} ${e.operator === "and" ? "&&" : "||"} ${r.code})`, type: "bool" };
  }

  // Lua floor semantics in standard C (no GCC statement expression, so other
  // consoles' compilers accept it). Operands go through temporaries because
  // they may have side effects and are used more than once.
  floorOp(op, a, b) {
    if (/^-?\d+$/.test(b) && Number(b) === 0) return null;
    const x = this.temp();
    const y = this.temp();
    const differ = `(${x} < 0) != (${y} < 0)`;
    // A zero divisor would trap on the 68000 (Lua raises an error): gives 0.
    const guard = /^-?\d+$/.test(b) ? "" : `${y} == 0 ? 0 : `;
    // In 32 bits: -32768 / -1 overflows a 16 bit int.
    if (op === "//") {
      return `(${x} = ${a}, ${y} = ${b}, ${guard}(s16)((s32)${x} / ${y} - ((s32)${x} % ${y} != 0 && ${differ})))`;
    }
    return `(${x} = ${a}, ${y} = ${b}, ${guard}(${x} = (s16)((s32)${x} % ${y}), (s16)(${x} != 0 && ${differ} ? ${x} + ${y} : ${x})))`;
  }

  // & | ~ need no care. Shifts follow Lua: 64 bit logical shifts (only the
  // low 16 bits are kept), a negative count shifts the other way, a count of
  // 64 or more gives 0. They run on unsigned values: shifting a negative value
  // left, or by the type's width or more, is undefined in C.
  bitwise(op, a, b) {
    if (op !== "<<" && op !== ">>") return `(s16)(${a} ${BITWISE[op]} ${b})`;
    const wide = "(unsigned long long)(long long)";
    const other = op === "<<" ? ">>" : "<<";
    if (/^-?\d+$/.test(b)) {
      let n = Number(b);
      let dir = op;
      if (n < 0) {
        n = -n;
        dir = other;
      }
      if (n >= 64 || (dir === "<<" && n >= 16)) return /^-?\w+$/.test(a) ? "0" : `(s16)(0 * (s32)${a})`;
      // Up to 16 the low 16 bits only need 32: unsigned long is enough.
      if (n <= 16) return `(s16)((unsigned long)(s32)${a} ${dir} ${n})`;
      return `(s16)(${wide}${a} >> ${n})`;
    }
    const x = this.temp();
    const n = this.temp();
    return `(${x} = ${a}, ${n} = ${b}, (s16)(${n} <= -64 || ${n} >= 64 ? 0 : ${n} >= 0 ? ${wide}${x} ${op} ${n} : ${wide}${x} ${other} -${n}))`;
  }

  need(node, r, type) {
    if (r.type === type) return true;
    this.error(node, `expected ${type}, got ${r.type}`);
    return false;
  }

  // -- calls --------------------------------------------------------------

  callLocal(e, fn, discard) {
    if (!fn.done && fn.ret === undefined) {
      this.error(e, `recursive call to '${fn.name}' before its return type is known (put a return first)`);
      return null;
    }
    if (e.arguments.length !== fn.arity) {
      this.error(e, `${fn.name} takes ${fn.arity} argument(s), got ${e.arguments.length}`);
      return null;
    }
    const vals = this.exprs(e.arguments);
    const args = e.arguments.map((a, i) => {
      const r = vals[i];
      if (r.type && r.type !== "int") {
        this.error(a, `${fn.name} argument ${i + 1} must be int, got ${r.type}`);
        return null;
      }
      return r.type ? r.code : null;
    });
    if (args.some((a) => a === null)) return null;
    if (fn.recursive) {
      // From inside its own body: a jump, not an expansion. Inside another
      // recursive function's body its stack would not be saved.
      const m = this.fns.slice().reverse().find((f) => f.machine);
      if (m && m.fn === fn) return this.recursiveCall(m, args, discard);
      if (this.fns.some((f) => f.machine && f.fn === fn)) {
        this.error(e, `'${fn.name}' cannot be called from '${m.fn.name}', a recursive function declared inside it`);
        return null;
      }
    }
    return this.inlineCall(e, fn, args, discard);
  }

  qualifiedName(base) {
    if (base.type === "Identifier") return base.name;
    if (base.type === "MemberExpression" && base.indexer === ".") {
      const left = this.qualifiedName(base.base);
      return left && `${left}.${base.identifier.name}`;
    }
    return null;
  }

  // discard: the value is not used (call statement).
  call(e, discard = false) {
    if (e.type !== "CallExpression") {
      this.error(e, "string/table calls are not supported");
      return null;
    }
    const name = this.qualifiedName(e.base);
    const local = e.base.type === "Identifier" ? this.lookup(name) : null;
    if (local && local.fn) return this.callLocal(e, local.fn, discard);
    const binding = name && this.bindings[name];
    if (!binding) {
      this.error(e, `unknown function '${name || "?"}' (no binding)`);
      return null;
    }
    if (binding.intrinsic) {
      const marker = binding.intrinsic(this, e, name);
      return marker ? { code: "", type: "void", marker, name } : null;
    }
    if (e.arguments.length !== binding.params.length) {
      this.error(e, `${name} takes ${binding.params.length} argument(s), got ${e.arguments.length}`);
      return null;
    }
    // "num" parameters take int or fixed point; mixed ints widen to fixed point.
    const vals = this.exprs(e.arguments);
    const anyFix = vals.some((v, i) => binding.params[i] === "num" && v.type === "fix");
    const args = vals.map((r, i) => {
      const want = binding.params[i];
      if (!r.type) return null;
      if (want === "num") {
        if (r.type !== "int" && r.type !== "fix") {
          this.error(e.arguments[i], `${name} argument ${i + 1} must be a number, got ${r.type}`);
          return null;
        }
        return anyFix && binding.returns === "num" ? this.toFix(r).code : r.code;
      }
      if (r.type !== want) {
        const widened = this.coerce(r, want); // int widens to fixed point
        if (!widened) {
          this.error(e.arguments[i], `${name} argument ${i + 1} must be ${want}, got ${r.type}`);
          return null;
        }
        return widened.code;
      }
      return r.code;
    });
    if (args.some((a) => a === null)) return null;
    // Arguments the C macro uses twice in one expression: evaluate them once.
    const setup = (binding.once || [])
      .filter((i) => !/^-?\w+$/.test(args[i]))
      .map((i) => {
        const t = this.temp();
        const assign = `${t} = ${args[i]}`;
        args[i] = t;
        return assign;
      });
    const fmt = anyFix && binding.formatFix ? binding.formatFix : binding.format;
    const call = fmt
      ? fmt.replace(/\$(\d+)/g, (_, n) => args[n - 1])
      : `${binding.c}(${args.join(", ")})`;
    const code = setup.length ? `(${[...setup, call].join(", ")})` : call;
    const type = binding.returns === "num" ? (anyFix ? "fix" : "int") : binding.returns;
    if (binding.prototype) this.protos.add(binding.prototype);
    if (binding.requires) this.requires.add(binding.requires); // also when used inside an expression
    return { code, type, requires: binding.requires, name };

  }
}

// "(a == b)" -> "a == b": clang warns about `if ((a == b))` (-Wparentheses-equality).
function unwrap(code) {
  if (!code || code[0] !== "(" || code[code.length - 1] !== ")") return code;
  let depth = 0;
  for (let i = 0; i < code.length - 1; i++) {
    if (code[i] === "(") depth++;
    else if (code[i] === ")") depth--;
    if (depth === 0) return code; // "(a) && (b)": the first paren closes early
  }
  return code.slice(1, -1);
}

function bad() {
  return { code: "0", type: null };
}

function emit(chunk, bindings, opts) {
  return new Emitter(bindings, opts).run(chunk);
}

module.exports = { emit, WAIT_MARK, CALL_MARK };
