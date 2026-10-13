// Replace v1..v8 style names in C source with the C lvalue of the engine
// variable chosen in the editor. Skips comments, string and char literals, and
// member accesses (x.v1, p->v1). Returns { code, unresolved } where unresolved
// lists names that matched the slot pattern but have no variable picked.
function substituteVars(code, resolve, slotPattern = /^v[1-9]\d*$/) {
  let out = "";
  const unresolved = new Set();
  let i = 0;
  const n = code.length;
  while (i < n) {
    const c = code[i];
    const next = code[i + 1];
    if (c === "/" && next === "/") {
      const end = code.indexOf("\n", i);
      const stop = end < 0 ? n : end;
      out += code.slice(i, stop);
      i = stop;
    } else if (c === "/" && next === "*") {
      const end = code.indexOf("*/", i + 2);
      const stop = end < 0 ? n : end + 2;
      out += code.slice(i, stop);
      i = stop;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && code[j] !== c && code[j] !== "\n") j += code[j] === "\\" ? 2 : 1;
      out += code.slice(i, j + 1);
      i = j + 1;
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_]/.test(code[j])) j++;
      const word = code.slice(i, j);
      const before = out.replace(/\s+$/, "").slice(-2);
      const member = before.endsWith(".") || before === "->";
      if (!member && slotPattern.test(word)) {
        const lvalue = resolve(word);
        if (lvalue) out += `(${lvalue})`;
        else {
          unresolved.add(word);
          out += word;
        }
      } else out += word;
      i = j;
    } else if (/[0-9]/.test(c)) {
      // number (also 0x1F, 1e5, 10u): keep whole so "1v1" style never splits
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_.]/.test(code[j])) j++;
      out += code.slice(i, j);
      i = j;
    } else {
      out += c;
      i++;
    }
  }
  return { code: out, unresolved: [...unresolved] };
}

module.exports = { substituteVars };
