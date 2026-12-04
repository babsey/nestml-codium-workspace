// A small highlighter for the Python code that NESTML generates: keywords, strings (also over several lines), comments,
// numbers, decorators, the names after `def` and `class`. It is not a parser, and the code is only shown, never run.

import { StreamLanguage, type StringStream } from "@codemirror/language";

const KEYWORDS = new Set(
  (
    "and as assert async await break class continue def del elif else except finally for from global if import in " +
    "is lambda nonlocal not or pass raise return try while with yield"
  ).split(" "),
);
const ATOMS = new Set(["None", "True", "False", "self", "cls"]);

interface State {
  quote: string | null; // inside a string over several lines: what closes it
  name: boolean; // the next word is the name that `def` or `class` makes
}

/** Take the rest of a string up to its closing quote (or the end of the line); false when it goes on to the next line. */
function inString(stream: StringStream, quote: string): boolean {
  while (!stream.eol()) {
    if (stream.peek() === "\\") {
      stream.next();
      stream.next();
    } else if (stream.match(quote)) {
      return true;
    } else {
      stream.next();
    }
  }
  return false;
}

function token(stream: StringStream, state: State): string | null {
  if (state.quote) {
    if (inString(stream, state.quote)) state.quote = null;
    return "string";
  }
  if (stream.eatSpace()) return null;
  if (stream.match("#")) {
    stream.skipToEnd();
    return "comment";
  }
  const triple = stream.match(/^(?:"""|''')/) as RegExpMatchArray | null;
  if (triple) {
    if (!inString(stream, triple[0])) state.quote = triple[0];
    return "string";
  }
  const quote = stream.peek();
  if (quote === '"' || quote === "'") {
    stream.next();
    inString(stream, quote); // a single-quoted string ends at its quote or at the end of the line
    return "string";
  }
  if (stream.match(/^(?:0[xX][\da-fA-F]+|\d[\d_]*\.?\d*(?:[eE][+-]?\d+)?|\.\d+)/)) return "number";
  if (stream.match(/^@[A-Za-z_][\w.]*/)) return "meta";
  if (stream.match(/^[A-Za-z_]\w*/)) {
    const word = stream.current();
    if (state.name) {
      state.name = false;
      return "def";
    }
    if (word === "def" || word === "class") state.name = true;
    if (KEYWORDS.has(word)) return "keyword";
    return ATOMS.has(word) ? "atom" : null;
  }
  stream.next();
  return null;
}

export const python = StreamLanguage.define<State>({
  name: "python",
  startState: () => ({ quote: null, name: false }),
  token,
  languageData: { commentTokens: { line: "#" } },
});
