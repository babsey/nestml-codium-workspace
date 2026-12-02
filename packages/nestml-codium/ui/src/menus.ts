// Drop-down menus of the toolbar (versions, compare). A menu is a button `[data-menu=name]` with a popup
// `#menu-<name>` next to it. The host fills it with items; choosing one calls `onChoose`. Item text is set with
// textContent only (labels can come from the server).

import { el } from "./dom";

export interface MenuItem {
  value: string;
  label: string;
  selected?: boolean;
}

export class Menu {
  private items: MenuItem[] = [];

  constructor(
    readonly button: HTMLButtonElement,
    private readonly popup: HTMLElement,
    private readonly onChoose: (value: string) => void,
  ) {
    button.addEventListener("click", () => (this.popup.hidden ? this.show() : this.close()));
    document.addEventListener("pointerdown", (e) => {
      if (!this.popup.hidden && !this.popup.contains(e.target as Node) && !button.contains(e.target as Node)) {
        this.close();
      }
    });
    popup.addEventListener("keydown", (e) => this.key(e));
    button.addEventListener("keydown", (e) => {
      if (e.key === "Escape") this.close();
    });
  }

  /** The label of the selected item, which the toolbar shows next to the icon. */
  get current(): MenuItem | undefined {
    return this.items.find((i) => i.selected);
  }

  set(items: MenuItem[]): void {
    this.items = items;
    this.button.disabled = items.length === 0;
    this.popup.replaceChildren(
      ...items.map((item) => {
        const b = el("button", "menu-item");
        b.type = "button";
        b.setAttribute("role", "menuitemradio");
        b.setAttribute("aria-checked", String(!!item.selected));
        b.dataset.value = item.value;
        b.append(el("span", "mark", item.selected ? "✓" : ""), el("span", "", item.label));
        b.addEventListener("click", () => {
          this.close();
          this.onChoose(item.value);
        });
        return b;
      }),
    );
    if (items.length === 0) this.close();
  }

  private show(): void {
    if (this.button.disabled) return;
    const r = this.button.getBoundingClientRect();
    this.popup.style.top = `${r.bottom + 4}px`;
    this.popup.style.left = `${Math.max(4, Math.min(r.left, window.innerWidth - 200))}px`;
    this.popup.hidden = false;
    this.button.setAttribute("aria-expanded", "true");
    const buttons = this.buttons();
    (buttons.find((b) => b.getAttribute("aria-checked") === "true") ?? buttons[0])?.focus();
  }

  private close(): void {
    this.popup.hidden = true;
    this.button.setAttribute("aria-expanded", "false");
  }

  private buttons(): HTMLButtonElement[] {
    return [...this.popup.querySelectorAll<HTMLButtonElement>("button")];
  }

  private key(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      this.close();
      this.button.focus();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const all = this.buttons();
      const at = all.indexOf(document.activeElement as HTMLButtonElement);
      e.preventDefault();
      all[(at + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus();
    }
  }
}
