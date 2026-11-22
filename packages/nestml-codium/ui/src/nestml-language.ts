import { StreamLanguage, StringStream } from "@codemirror/language";
import { tags } from "@lezer/highlight";

export const BLOCKS = [
  "model",
  "state",
  "parameters",
  "internals",
  "equations",
  "input",
  "output",
  "update",
  "onReceive",
  "onCondition",
];
export const KEYWORDS = [
  "function",
  "inline",
  "kernel",
  "recordable",
  "return",
  "if",
  "elif",
  "else",
  "for",
  "while",
  "in",
  "step",
  "and",
  "or",
  "not",
  "inf",
  "spike",
  "continuous",
  "inhibitory",
  "excitatory",
];
export const TYPES = ["integer", "real", "string", "boolean", "void"];
export const UNITS = ["mV", "V", "ms", "s", "Hz", "nS", "pA", "nA", "pF", "ohm", "Mohm", "mol", "kg", "m", "K"];

const set = (xs: string[]) => new Set(xs);
const blocks = set(BLOCKS),
  keywords = set(KEYWORDS),
  types = set(TYPES),
  units = set(UNITS);
const atoms = set(["true", "True", "false", "False"]);

export interface State {
  inDocstring: boolean;
}

/** Tokenizer for NESTML: Python-like layout, `#` comments, `"""` docstrings, `V_m'` derivatives. */
export function token(stream: StringStream, state: State): string | null {
  if (state.inDocstring) {
    while (!stream.eol()) {
      if (stream.match('"""')) {
        state.inDocstring = false;
        break;
      }
      stream.next();
    }
    return "comment";
  }
  if (stream.eatSpace()) return null;
  if (stream.match('"""')) {
    state.inDocstring = true;
    return token(stream, state);
  }
  if (stream.eat("#")) {
    stream.skipToEnd();
    return "comment";
  }
  if (stream.eat('"')) {
    while (!stream.eol()) {
      const ch = stream.next();
      if (ch === "\\") stream.next();
      else if (ch === '"') break;
    }
    return "string";
  }
  if (stream.eat("@")) {
    stream.match(/^[A-Za-z_]\w*/);
    return "meta";
  }
  if (stream.match(/^(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?/)) return "number";
  if (stream.match(/^[A-Za-z_$][\w$]*/)) {
    const word = stream.current();
    if (stream.peek() === "'") {
      while (stream.eat("'")) {
        /* differential order */
      }
      return "derivative";
    }
    if (blocks.has(word) || keywords.has(word)) return "keyword";
    if (types.has(word)) return "typeName";
    if (units.has(word)) return "unit";
    if (atoms.has(word)) return "atom";
    return "variableName";
  }
  if (stream.match(/^(?:<-|\*\*|<<|>>|<=|>=|==|!=|<>|[-+*\/%]=|\.\.\.|[-+*\/%=<>~|^&?:,;.()[\]])/)) return "operator";
  stream.next();
  return null;
}

export const nestml = StreamLanguage.define<State>({
  name: "nestml",
  startState: () => ({ inDocstring: false }),
  copyState: (s) => ({ ...s }),
  token,
  languageData: { commentTokens: { line: "#" } },
  tokenTable: { unit: tags.unit, derivative: tags.special(tags.variableName) },
});
