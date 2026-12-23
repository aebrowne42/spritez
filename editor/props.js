// Finds `static props = { ... }` in a script so its settings can be shown in the inspector.
// It only reads plain values and never runs the script.
export function readProps(code) {
  const start = /static\s+props\s*=\s*(?=\{)/.exec(code);
  if (!start) return {};
  let i = start.index + start[0].length;

  const skip = () => {
    for (;;) {
      if (/\s/.test(code[i] ?? '')) i++;
      else if (code.startsWith('//', i)) { const end = code.indexOf('\n', i); i = end < 0 ? code.length : end; }
      else if (code.startsWith('/*', i)) { const end = code.indexOf('*/', i); i = end < 0 ? code.length : end + 2; }
      else return;
    }
  };
  const match = (re) => { re.lastIndex = i; const m = re.exec(code); if (m) i = re.lastIndex; return m; };
  const fail = () => { throw new Error('not a plain value'); };

  const value = () => {
    skip();
    const c = code[i];
    if (c === '{') {
      i++;
      const out = {};
      for (;;) {
        skip();
        if (code[i] === '}') { i++; return out; }
        const key = '\'"'.includes(code[i]) ? value() : match(/[\w$]+/y)?.[0] ?? fail();
        skip();
        if (code[i++] !== ':') fail();
        out[key] = value();
        skip();
        if (code[i] === ',') i++; else if (code[i] !== '}') fail();
      }
    }
    if (c === '[') {
      i++;
      const out = [];
      for (;;) {
        skip();
        if (code[i] === ']') { i++; return out; }
        out.push(value());
        skip();
        if (code[i] === ',') i++; else if (code[i] !== ']') fail();
      }
    }
    const text = match(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"/y);
    if (text) return (text[1] ?? text[2]).replace(/\\(.)/g, (_m, ch) => ({ n: '\n', t: '\t' }[ch] ?? ch));
    const number = match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/iy);
    if (number) return Number(number[0]);
    const word = match(/true|false|null/y);
    if (word) return { true: true, false: false, null: null }[word[0]];
    return fail();
  };
  try { return value(); } catch { return {}; }
}
