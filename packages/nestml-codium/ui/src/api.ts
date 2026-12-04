export interface Finding {
  severity: "error" | "warning" | "info";
  code: string;
  message: string;
  line?: number;
  column?: number;
}
export interface ModelInfo {
  id: string;
  latest: number;
  validated: boolean; // the latest version passed the check when it was saved
}
export interface ModelDoc {
  id: string;
  version: number;
  code: string;
  hash: string; // of the text: an overwriting Save is based on it
  validated: boolean;
}
export interface LibraryItem {
  kind: string;
  name: string;
  size: number;
}
export interface LibraryDoc {
  kind: string;
  name: string;
  code: string;
}
export interface GenerationReport {
  target: string;
  verdict: "generated" | "model_errors" | "inconclusive" | "timeout" | "internal";
  findings: Finding[];
  detail: string | null;
  duration_s: number;
  cached: boolean;
}
/** The generation report with the Python code NESTML made for the model (`files` is empty when it made none). */
export interface PythonReport extends GenerationReport {
  files: { name: string; code: string }[];
}
/** The settings of a characterisation; null where the server works the value out from the model. */
export interface CharOptions {
  step: number;
  weight: number | null;
  pulse_amplitude: number | null;
  pulse_start: number;
  pulse_stop: number;
  pulse_total: number;
  ramp_max: number | null;
  ramp_duration: number;
  noise_mean: number | null;
  noise_std: number | null;
  noise_duration: number;
  noise_seed: number;
  noise_kind: number;
  noise_tau: number;
  fi_max: number | null;
  fi_points: number;
  fi_duration: number;
  fi_fine_before: number;
  fi_fine_after: number;
  train_rate: number;
  train_weight: number | null;
  train_duration: number;
  train_kind: number;
  train_seed: number;
  burst_spikes: number;
  burst_gap: number;
  mix_exc_rate: number | null;
  mix_inh_rate: number | null;
  mix_duration: number;
  mix_seed: number;
  sweep_points: number;
  sweep_max: number | null;
  sweep_duration: number;
  fi_fine_step: number;
  screen_param: string | null; // the parameter to change (null: the first of the usual ones the model has)
  screen_param2: string | null; // a second parameter: the measure is made for every pair of values (null: none)
  screen_points2: number;
  screen_measure: "rate" | "psp" | "onset";
  screen_from: number; // the values run from screen_from to screen_to times the value of the model
  screen_to: number;
  screen_points: number;
  screen_current: number | null;
  screen_duration: number;
  screens: ScreenOptions[]; // the panels of the screen: each has the screen_* settings
  part_budget: number; // s: the time one long figure (sweep, f-I curve, screen) may take
  run_budget: number; // s: the time the whole run may take (the server stops it after that)
}
export interface CharTrace {
  t: number[]; // ms
  series: Record<string, number[]>; // a state variable: its values at those times
  spikes: number[]; // ms
}
export interface Characterisation {
  verdict: "ok" | "model_errors" | "cannot_simulate" | "timeout" | "internal";
  detail: string | null;
  findings: Finding[];
  model?: string;
  step?: number;
  primary?: string; // the variable that is the plot of its own (V_m)
  variables?: { name: string; unit: string }[];
  threshold?: number | null;
  spike_ports?: string[];
  current?: { name: string; unit: string; via: "port" | "parameter" } | null;
  options?: CharOptions;
  parameters?: { name: string; value: number; unit: string }[]; // the parameters of the model, for the screen
  psp?: (CharTrace & { port: string; weight: number; at: number })[];
  /** A Poisson spike train on each spike port: its spikes (ms), the response and the neuron's own spikes. */
  train?: (CharTrace & {
    port: string;
    effect: "excitatory" | "inhibitory"; // one spike raises or lowers the membrane potential
    rate: number;
    weight: number;
    kind?: "poisson" | "regular" | "bursting"; // missing: a result made before the kind was a setting (Poisson)
    burst?: { spikes: number; gap: number }; // of a bursting train: spikes in a burst, ms between them
    seed: number;
    inputs: number[];
  })[];
  /** A Poisson train on every spike port at once: the excitatory ones at one rate, the inhibitory ones at another.
   * `message` (and nothing else) when the model has fewer than two spike ports. */
  mix?: MixRun | { message: string } | null;
  /** The output rate against the input rate for a Poisson train on each spike port, a point at a time (null: not made). */
  sweep?: { port: string; weight: number; duration: number; rates: number[]; outputs: (number | null)[] }[];
  pulse?: (CharTrace & { amplitude: number; start: number; stop: number }) | null;
  /** A current that rises in a straight line from 0 to `maximum`; `first_spike_at` is the current of the first spike. */
  ramp?: (CharTrace & { maximum: number; duration: number; first_spike_at: number | null }) | null;
  /** A noisy current: a mean and Gaussian noise (held 2 ms, or an Ornstein-Uhlenbeck current); `rate` is in Hz. */
  noise?:
    | (CharTrace & {
        mean: number;
        std: number;
        duration: number;
        seed: number;
        rate: number;
        kind?: "white" | "ou"; // missing: a result made before the kind was a setting (white)
        tau?: number; // ms, of the Ornstein-Uhlenbeck current
      })
    | null;
  fi?: {
    currents: number[]; // the whole curve, in order
    rates: (number | null)[]; // null: not made yet (the curve is sent a point at a time)
    duration: number;
    /** The small steps right after the current at which the neuron starts to fire, on their own (null: none). */
    fine: { onset: number | null; step: number; currents: number[]; rates: (number | null)[] } | null;
    no_onset?: boolean; // the neuron did not fire with any current that was tried: there is no fine segment
  } | null;
  /** The panels of the parameter screen, in order (null: not made yet). */
  screen?: (ScreenResult | null)[];
  /** The long figures that were stopped by their time budget: how far each got. */
  limits?: Record<string, { after_s: number; done: number; of: number }>;
  notes?: string[];
  duration_s: number;
  cached: boolean;
}
/** One measure of the model for each value of one of its parameters: a panel of the screen (`message`: why none). */
export interface ScreenResult {
  param: string | null;
  measure: "rate" | "psp" | "onset";
  unit: string | null; // the unit of the parameter
  baseline?: number; // its value in the model
  values: number[];
  results: (number | null)[]; // null: the measure does not exist for that value (no spike, for the onset)
  duration?: number;
  current?: number | null; // the constant current of the rate
  port?: string | null; // the spike port of the PSP
  weight?: number | null;
  message: string;
  /** With a second parameter: its name, unit, value in the model and values, and `grid[j][i]` for `values2[j]`, `values[i]`. */
  param2?: string;
  unit2?: string;
  baseline2?: number;
  values2?: number[];
  grid?: (number | null)[][];
  /** The screen was stopped by its time budget after `done` of `of` values. */
  incomplete?: { done: number; of: number; after_s: number };
}
/** The settings of one panel of the screen. */
export type ScreenOptions = Pick<
  CharOptions,
  | "screen_param"
  | "screen_param2"
  | "screen_points2"
  | "screen_measure"
  | "screen_from"
  | "screen_to"
  | "screen_points"
  | "screen_current"
  | "screen_duration"
>;
/** The response to a train on every spike port at once (the part `mix`). */
export type MixRun = CharTrace & {
  duration: number;
  seed: number;
  rate: number; // the output rate of the neuron (Hz)
  ports: { port: string; effect: "excitatory" | "inhibitory"; rate: number; weight: number; inputs: number[] }[];
};
/** One part of a characterisation, sent as soon as it is made (`stage` tells what is going on and is not part of it). */
export interface CharEvent {
  part: string;
  data?: unknown;
}
export interface NestmlEnvironment {
  version: string | null;
  ready: boolean;
  problem: string | null;
  supported: boolean | null;
  warning: string | null;
}
/** What the settings dialog shows (`GET /api/setup`): the engine, the docs and the library, and where the files are. */
export interface SetupReport {
  attention: boolean; // NESTML itself cannot be used
  engine: {
    ok: boolean;
    python: string;
    version: string | null;
    ready: boolean;
    supported: boolean | null;
    minimum: string;
    source: string;
    message: string;
  };
  docs: { ok: boolean; folder: string; models: number; reference: string[]; message: string };
  library: { ok: boolean; folder: string; total: number; by_kind: Record<string, number>; message: string };
  /** Null when the server is not the stand-alone app: nothing to edit. */
  locations: {
    workspace: { path: string; source: string };
    library: { path: string; source: string };
    docs: { path: string; source: string };
    port: { value: number; source: string };
    engine: { python: string | null; source: string };
    settings_file: { path: string; found: boolean };
    problems: string[];
  } | null;
  fetches: Record<FetchName, FetchStatus>;
}
export type FetchName = "docs" | "library";
export interface FetchStatus {
  state: "idle" | "running" | "done" | "error";
  log: string[];
  error: string | null;
  started_at: string | null;
  finished_at: string | null;
  result: { ref: string; saved: number; failed: number } | null;
}
export type SettingsKey = "port" | "workspace" | "library_dir" | "docs_dir";
export interface VersionInfo {
  version: number;
  validated: boolean;
}
export interface Completion {
  label: string;
  type: string;
  detail: string;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public kind: string,
    message: string,
    public diff?: string,
  ) {
    super(message);
  }
}

/** Backend interface: HTTP today, an MCP App transport later (same shape, see PLAN.md). */
export interface Backend {
  models(): Promise<ModelInfo[]>;
  model(id: string, version?: number): Promise<ModelDoc>;
  history(id: string): Promise<VersionInfo[]>;
  library(): Promise<LibraryItem[]>;
  libraryModel(kind: string, name: string): Promise<LibraryDoc>;
  check(code: string): Promise<Finding[]>;
  generation(code: string): Promise<GenerationReport>;
  /** The Python code that NESTML generates for the model (seconds: the same generation as the check). */
  python(code: string): Promise<PythonReport>;
  /** The synaptic response, the pulse response and the f-I curve of the model (seconds: it generates and runs code). */
  characterisation(code: string, options: Partial<CharOptions>): Promise<Characterisation>;
  /** The parts of a characterisation as they are made (the f-I curve last, a point at a time); stops when *signal* aborts. */
  characterisationStream(
    code: string,
    options: Partial<CharOptions>,
    onEvent: (event: CharEvent) => void,
    signal: AbortSignal,
    parts?: string[],
  ): Promise<void>;
  /** The result of an earlier run of this text with these settings (kept in files on the server), or null: no run starts. */
  characterisationStored(
    code: string,
    options: Partial<CharOptions>,
    parts?: string[],
  ): Promise<Characterisation | null>;
  /** Save as the next version; with *overwriteHash* rewrite the newest version (the file must still hash to it). */
  save(
    id: string,
    code: string,
    baseVersion?: number,
    overwriteHash?: string,
  ): Promise<{ id: string; version: number; hash: string }>;
  /** Delete a version, or the model with all its versions when *version* is left out (moved to the trash). */
  remove(id: string, version?: number): Promise<void>;
  environment(): Promise<NestmlEnvironment>;
  /** The settings dialog's report (a few seconds when the engine is another Python). */
  setup(): Promise<SetupReport>;
  /** Save the port and folders for the next start; *changes* has only what changed (null: the default). */
  saveSettings(changes: Partial<Record<SettingsKey, string | number | null>>): Promise<{ restart_needed: boolean }>;
  startFetch(what: FetchName): Promise<FetchStatus>;
  fetchStatus(what: FetchName): Promise<FetchStatus>;
  completions(prefix: string, types?: string[]): Promise<Completion[]>;
  hover(word: string): Promise<string | null>;
  vocabulary(): Promise<unknown>;
  reportState(state: Record<string, unknown>): Promise<void>;
}

export class HttpBackend implements Backend {
  constructor(private token: string) {}

  private async call<T>(path: string, body?: unknown): Promise<T> {
    const res = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let env;
    try {
      env = await res.json();
    } catch {
      // Not our JSON envelope: typically an outdated server that does not know this route yet.
      const hint = res.status === 404 ? " (the server may be outdated: restart nestml-codium)" : "";
      throw new ApiError(res.status, "http", `${path} answered HTTP ${res.status} without JSON${hint}`);
    }
    if (!env.ok) throw new ApiError(res.status, env.kind, env.message, env.diff);
    return env.data as T;
  }

  models() {
    return this.call<ModelInfo[]>("/api/models");
  }
  model(id: string, version?: number) {
    const q = version === undefined ? "" : `?version=${version}`;
    return this.call<ModelDoc>(`/api/models/${encodeURIComponent(id)}${q}`);
  }
  history(id: string) {
    return this.call<VersionInfo[]>(`/api/history/${encodeURIComponent(id)}`);
  }
  library() {
    return this.call<LibraryItem[]>("/api/library");
  }
  libraryModel(kind: string, name: string) {
    return this.call<LibraryDoc>(`/api/library/${encodeURIComponent(kind)}/${encodeURIComponent(name)}`);
  }
  check(code: string) {
    return this.call<Finding[]>("/api/check", { code });
  }
  async characterisationStream(
    code: string,
    options: Partial<CharOptions>,
    onEvent: (event: CharEvent) => void,
    signal: AbortSignal,
    parts?: string[],
  ): Promise<void> {
    const path = "/api/characterisation/stream";
    const res = await fetch(path, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ code, options, parts }), // parts: only these (undefined: all of them)
      signal,
    });
    if (!res.ok || !res.body) {
      let message = `${path} answered HTTP ${res.status}`;
      try {
        message = (await res.json()).message ?? message; // our envelope: the reason (a bad setting)
      } catch {
        if (res.status === 404) message += " (the server may be outdated: restart nestml-codium)";
      }
      throw new ApiError(res.status, "http", message);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let pending = "";
    for (;;) {
      const { done, value } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      const lines = pending.split("\n");
      pending = lines.pop() ?? ""; // the last piece may be half a line
      for (const line of lines) {
        if (!line.trim()) continue;
        const env = JSON.parse(line);
        if (!env.ok) throw new ApiError(res.status, env.kind, env.message);
        onEvent(env.data as CharEvent);
      }
      if (done) return;
    }
  }
  characterisationStored(code: string, options: Partial<CharOptions>, parts?: string[]) {
    return this.call<Characterisation | null>("/api/characterisation/stored", { code, options, parts });
  }
  characterisation(code: string, options: Partial<CharOptions>) {
    return this.call<Characterisation>("/api/characterisation", { code, options });
  }
  generation(code: string) {
    return this.call<GenerationReport>("/api/generation", { code });
  }
  python(code: string) {
    return this.call<PythonReport>("/api/python", { code });
  }
  save(id: string, code: string, baseVersion?: number, overwriteHash?: string) {
    return this.call<{ id: string; version: number; hash: string }>("/api/save", {
      id,
      code,
      base_version: baseVersion,
      ...(overwriteHash === undefined ? {} : { overwrite: true, base_hash: overwriteHash }),
    });
  }
  async remove(id: string, version?: number) {
    await this.call("/api/delete", { id, version });
  }
  setup() {
    return this.call<SetupReport>("/api/setup");
  }
  saveSettings(changes: Partial<Record<SettingsKey, string | number | null>>) {
    return this.call<{ restart_needed: boolean }>("/api/setup/settings", changes);
  }
  startFetch(what: FetchName) {
    return this.call<FetchStatus>("/api/setup/fetch", { what });
  }
  fetchStatus(what: FetchName) {
    return this.call<FetchStatus>(`/api/setup/fetch/${what}`);
  }
  environment() {
    return this.call<NestmlEnvironment>("/api/environment");
  }
  completions(prefix: string, types?: string[]) {
    const only = types ? `&types=${encodeURIComponent(types.join(","))}` : "";
    return this.call<Completion[]>(`/api/completions?prefix=${encodeURIComponent(prefix)}${only}`);
  }
  hover(word: string) {
    return this.call<string | null>(`/api/hover?word=${encodeURIComponent(word)}`);
  }
  vocabulary() {
    return this.call<unknown>("/api/vocabulary");
  }
  async reportState(state: Record<string, unknown>) {
    await this.call("/api/state", state);
  }
}
