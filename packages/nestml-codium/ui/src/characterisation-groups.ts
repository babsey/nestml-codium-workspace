// The plot groups of the Characterisation tab: one group for each figure, each a section that can be opened and closed,
// with the settings of that figure inside it. The figures are in views (synapse behaviour, stimuli, ...): one view is
// shown at a time, and a figure of another view is not made. The groups
// are made once and stay (the fields of the settings keep their values and their focus while the charts are drawn again);
// what is drawn again is the body of each group. Which groups are closed is kept in the browser (localStorage).

import { addExports } from "./characterisation-export";
import type { SettingKey } from "./characterisation-model";
import { el } from "./dom";

export type GroupId = "psp" | "train" | "mix" | "sweep" | "pulse" | "ramp" | "noise" | "fi" | "screen";
export type ViewId = "synapse" | "stimuli" | "parameters";

/** The views, in the order of their buttons: what the neuron does with its synapses, with injected currents, and when
 * one of its parameters is changed. */
export const VIEWS: { id: ViewId; title: string }[] = [
  { id: "synapse", title: "Synapse" },
  { id: "stimuli", title: "Stimuli" },
  { id: "parameters", title: "Parameters" },
];

/** The groups in the order they are drawn, with the settings that belong to each. The titles are those of the figures. */
export const GROUPS: { id: GroupId; view: ViewId; title: string; keys: SettingKey[] }[] = [
  { id: "psp", view: "synapse", title: "Synaptic response", keys: ["weight"] },
  {
    id: "train",
    view: "synapse",
    title: "Response to a spike train",
    keys: ["train_rate", "train_weight", "train_duration", "train_kind", "burst_spikes", "burst_gap", "train_seed"],
  },
  {
    id: "mix",
    view: "synapse",
    title: "Excitatory and inhibitory trains together",
    keys: ["mix_exc_rate", "mix_inh_rate", "mix_duration", "mix_seed"],
  },
  {
    id: "sweep",
    view: "synapse",
    title: "Output rate against input rate",
    keys: ["sweep_points", "sweep_max", "sweep_duration"],
  },
  {
    id: "pulse",
    view: "stimuli",
    title: "Response to pulse current injection",
    keys: ["pulse_amplitude", "pulse_start", "pulse_stop", "pulse_total"],
  },
  { id: "ramp", view: "stimuli", title: "Response to a current ramp", keys: ["ramp_max", "ramp_duration"] },
  {
    id: "noise",
    view: "stimuli",
    title: "Response to a noisy current",
    keys: ["noise_mean", "noise_std", "noise_duration", "noise_kind", "noise_tau", "noise_seed"],
  },
  {
    id: "fi",
    view: "stimuli",
    title: "f-I curve",
    keys: ["fi_max", "fi_points", "fi_duration", "fi_fine_before", "fi_fine_after", "fi_fine_step"],
  },
  {
    id: "screen",
    view: "parameters",
    title: "Parameter screen",
    keys: [
      "screen_param",
      "screen_param2",
      "screen_measure",
      "screen_from",
      "screen_to",
      "screen_points",
      "screen_points2",
      "screen_current",
      "screen_duration",
    ],
  },
];

/**
 * The parts of a run that a change of a group's settings makes again. The sweep takes the weights and the seeds of the
 * trains, so a change in the train group asks for both (the server makes the sweep again only if what it depends on
 * changed, else it is served as it was).
 */
export const GROUP_PARTS: Record<GroupId, GroupId[]> = {
  psp: ["psp", "screen"], // the PSP measure of the screen takes the weight
  train: ["train", "mix", "sweep"], // the mix and the sweep take the weights of the trains
  mix: ["mix"],
  sweep: ["sweep"],
  pulse: ["pulse"],
  ramp: ["ramp"],
  noise: ["noise"],
  fi: ["fi"],
  screen: ["screen"],
};
export const ALL_PARTS: GroupId[] = GROUPS.map((g) => g.id);

/** The event that says a part has come (the curves send a plan first, then their points). */
export const MARKER: Record<GroupId, string> = {
  psp: "psp",
  train: "train",
  mix: "mix",
  sweep: "sweep_plan",
  pulse: "pulse",
  ramp: "ramp",
  noise: "noise",
  fi: "fi_plan",
  screen: "screen",
};

/** The settings that are for every figure: they are not in a group. */
export const GENERAL_KEYS: SettingKey[] = ["step", "part_budget", "run_budget"];

export const GROUPS_KEY = "nestml-codium-characterisation-closed";
export const VIEW_KEY = "nestml-codium-characterisation-view";

function readView(): ViewId {
  try {
    const stored = localStorage.getItem(VIEW_KEY);
    return VIEWS.find((v) => v.id === stored)?.id ?? VIEWS[0].id;
  } catch {
    return VIEWS[0].id;
  }
}

function readClosed(): Set<string> {
  try {
    const stored = JSON.parse(localStorage.getItem(GROUPS_KEY) ?? "[]");
    return new Set(Array.isArray(stored) ? stored.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

function writeClosed(closed: Set<string>): void {
  try {
    if (closed.size) localStorage.setItem(GROUPS_KEY, JSON.stringify([...closed]));
    else localStorage.removeItem(GROUPS_KEY);
  } catch {
    /* only the memory of the choice is lost */
  }
}

export class Groups {
  readonly element = el("div", "ch-groups");
  private readonly bodies = new Map<GroupId, HTMLElement>();
  private readonly details = new Map<GroupId, HTMLDetailsElement>();
  private opened: (id: GroupId) => void = () => {};
  private current: ViewId = readView();

  /** *form* makes the settings form for the keys of a group: the panel owns the fields, the groups only hold them. */
  constructor(form: (keys: SettingKey[], group: GroupId) => HTMLElement) {
    const closed = readClosed();
    for (const group of GROUPS) {
      const details = el("details", "ch-group");
      details.dataset.part = group.id;
      details.open = !closed.has(group.id);
      details.hidden = group.view !== this.current;
      this.details.set(group.id, details);
      details.addEventListener("toggle", () => {
        const now = readClosed();
        if (details.open) now.delete(group.id);
        else now.add(group.id);
        writeClosed(now);
        if (details.open) this.opened(group.id); // a figure that is opened and has no plot is made
      });
      const settings = el("details", "ch-settings ch-group-settings");
      settings.append(el("summary", "", "Settings"), form(group.keys, group.id));
      const body = el("div", "ch-group-body");
      this.bodies.set(group.id, body);
      details.append(el("summary", "ch-group-title", group.title), settings, body);
      this.element.append(details);
    }
  }

  /** Whether the group is open and in the view that is shown: a figure that is closed, or in another view, is not made. */
  isOpen(id: GroupId): boolean {
    const details = this.details.get(id);
    return details ? details.open && !details.hidden : true;
  }

  get view(): ViewId {
    return this.current;
  }

  /** Show the groups of a view and hide the others (what is hidden has its plot kept, and is not made). */
  setView(view: ViewId): void {
    this.current = view;
    for (const group of GROUPS) this.details.get(group.id)!.hidden = group.view !== view;
    try {
      localStorage.setItem(VIEW_KEY, view);
    } catch {
      /* only the memory of the choice is lost */
    }
  }

  /** Call *callback* with the id of a group that was just opened (by a click on its title). */
  onOpen(callback: (id: GroupId) => void): void {
    this.opened = callback;
  }

  /**
   * Put the drawn sections into their groups (the first five, in the order of GROUPS), without their titles. Only the
   * groups in *plotted* get theirs: the others have no plot (not made, or made for other settings) and are empty.
   */
  show(sections: readonly HTMLElement[], plotted: ReadonlySet<GroupId> | null = null): void {
    GROUPS.forEach((group, i) => {
      const section = plotted && !plotted.has(group.id) ? undefined : sections[i];
      section?.querySelector(":scope > h3")?.remove(); // the title is the summary of the group
      const body = this.bodies.get(group.id)!;
      body.replaceChildren(...Array.from(section?.childNodes ?? []));
      addExports(body, group.id);
    });
  }

  /** Empty every group (nothing is drawn for this model). */
  clear(): void {
    for (const body of this.bodies.values()) body.replaceChildren();
  }

  /** Whether every group has something in it: the figures of a run are all drawn (or say why they are not). */
  get filled(): boolean {
    return [...this.bodies.values()].every((b) => b.childNodes.length > 0);
  }
}
