import { StreamLanguage, StringStream } from "@codemirror/language";
import { tags } from "@lezer/highlight";

// The word lists the highlighter starts with. The server's vocabulary (`/api/vocabulary`, read from the language spec)
// replaces them as soon as it arrives; these stay in use when it cannot be read.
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

export interface Vocabulary {
  blocks: string[];
  keywords: string[];
  types: string[];
  atoms: string[];
  units: string[];
}

export const FALLBACK: Vocabulary = {
  blocks: BLOCKS,
  keywords: KEYWORDS,
  types: TYPES,
  atoms: ["true", "True", "false", "False"],
  units: UNITS,
};

const KINDS = ["blocks", "keywords", "types", "atoms", "units"] as const;

/** The vocabulary in a server answer, or null when it is not five lists of strings (never trusted as it comes). */
export function parseVocabulary(raw: unknown): Vocabulary | null {
  if (typeof raw !== "object" || raw === null) return null;
  const record = raw as Record<string, unknown>;
  const lists: Partial<Vocabulary> = {};
  for (const kind of KINDS) {
    const list = record[kind];
    if (!Array.isArray(list) || !list.every((w) => typeof w === "string")) return null;
    lists[kind] = list as string[];
  }
  return lists as Vocabulary;
}

interface Sets {
  blocks: Set<string>;
  keywords: Set<string>;
  types: Set<string>;
  atoms: Set<string>;
  units: Set<string>;
}

const toSets = (v: Vocabulary): Sets => ({
  blocks: new Set(v.blocks),
  keywords: new Set(v.keywords),
  types: new Set(v.types),
  atoms: new Set(v.atoms),
  units: new Set(v.units),
});

// A one-letter unit (`V`, `s`, `m`, `C`, `N`, `T`...) is also a likely variable name, so it counts as a unit only where
// a unit can stand: after a number (`1 s`, `1 / s`) or as the type of a declaration (`x m = 1 m`).
const AFTER_VALUE = /[\d.]\s*(?:[/*]\s*)?$/;
const AFTER_NAME = /[\w\]]\s+$/;
const ENDS_DECLARATION = /^\s*(?:=|<-|#|$)/;

function unitContext(stream: StringStream): boolean {
  const before = stream.string.slice(0, stream.start);
  if (AFTER_VALUE.test(before)) return true;
  return AFTER_NAME.test(before) && ENDS_DECLARATION.test(stream.string.slice(stream.pos));
}

export interface State {
  inDocstring: boolean;
}

/** Tokenizer for NESTML: Python-like layout, `#` comments, `"""` docstrings, `V_m'` derivatives. */
function tokenWith(sets: Sets, stream: StringStream, state: State): string | null {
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
    return tokenWith(sets, stream, state);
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
    if (sets.blocks.has(word) || sets.keywords.has(word)) return "keyword";
    if (sets.types.has(word)) return "typeName";
    if (sets.units.has(word) && (word.length > 1 || unitContext(stream))) return "unit";
    if (sets.atoms.has(word)) return "atom";
    return "variableName";
  }
  if (stream.match(/^(?:<-|\*\*|<<|>>|<=|>=|==|!=|<>|[-+*\/%]=|\.\.\.|[-+*\/%=<>~|^&?:,;.()[\]])/)) return "operator";
  stream.next();
  return null;
}

/** A tokenizer for a vocabulary. */
export function makeToken(vocabulary: Vocabulary): (stream: StringStream, state: State) => string | null {
  const sets = toSets(vocabulary);
  return (stream, state) => tokenWith(sets, stream, state);
}

export const token = makeToken(FALLBACK);

export function createNestml(vocabulary: Vocabulary) {
  return StreamLanguage.define<State>({
    name: "nestml",
    startState: () => ({ inDocstring: false }),
    copyState: (s) => ({ ...s }),
    token: makeToken(vocabulary),
    languageData: { commentTokens: { line: "#" } },
    tokenTable: { unit: tags.unit, derivative: tags.special(tags.variableName) },
  });
}

export const nestml = createNestml(FALLBACK);
