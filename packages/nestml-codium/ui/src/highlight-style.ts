// How the tokens of the editors are coloured (from the variables of the theme): the NESTML editor and the Python view.

import { HighlightStyle } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";

export const highlight = HighlightStyle.define([
  { tag: t.keyword, color: "var(--tok-keyword)", fontWeight: "600" },
  { tag: t.typeName, color: "var(--tok-type)" },
  { tag: t.unit, color: "var(--tok-unit)" },
  { tag: [t.number, t.atom], color: "var(--tok-number)" },
  { tag: t.string, color: "var(--tok-string)" },
  { tag: t.comment, color: "var(--tok-comment)", fontStyle: "italic" },
  { tag: t.meta, color: "var(--tok-meta)" },
  { tag: t.special(t.variableName), color: "var(--tok-derivative)" },
  { tag: t.operator, color: "var(--tok-operator)" },
  { tag: t.definition(t.variableName), color: "var(--tok-type)", fontWeight: "600" },
]);
