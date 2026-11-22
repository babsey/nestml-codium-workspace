import type { Finding } from "./api";
import { displayPosition } from "./findings-model";

export const ICON = { error: "✖", warning: "▲", info: "ℹ" } as const;

/** Create an element. Text goes in through textContent only: messages come from the server and from model code. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** One finding as a list row: a real button (keyboard friendly) showing position, message and code. */
export function findingRow(f: Finding, onSelect: (f: Finding) => void): HTMLElement {
  const li = el("li");
  const button = el("button", `finding ${f.severity}`);
  button.type = "button";
  button.title = f.code;
  button.append(
    el("span", "sev", ICON[f.severity]),
    el("span", "sr-only", f.severity),
    el("span", "where", displayPosition(f)),
    el("span", "msg", f.message),
    el("span", "code", f.code),
  );
  button.addEventListener("click", () => onSelect(f));
  li.append(button);
  return li;
}
