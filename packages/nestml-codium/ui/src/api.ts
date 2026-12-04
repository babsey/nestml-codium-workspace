import type { CharOptions, Characterisation, CharEvent } from "./api-characterisation";
import type { SetupReport, FetchName, FetchStatus, SettingsKey } from "./api-setup";
import type { Preset } from "./api-presets";

export * from "./api-characterisation";
export * from "./api-presets";
export * from "./api-setup";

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
export interface NestmlEnvironment {
  version: string | null;
  ready: boolean;
  problem: string | null;
  supported: boolean | null;
  warning: string | null;
}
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
  /** The saved presets of a model (named sets of parameter values). */
  presets(id: string): Promise<Preset[]>;
  /** Keep a preset; refused as a conflict when the name is taken and *overwrite* is not set. */
  savePreset(id: string, name: string, values: Record<string, string>, overwrite?: boolean): Promise<Preset>;
  deletePreset(id: string, name: string): Promise<void>;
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
  presets(id: string) {
    return this.call<Preset[]>(`/api/presets/${encodeURIComponent(id)}`);
  }
  savePreset(id: string, name: string, values: Record<string, string>, overwrite = false) {
    return this.call<Preset>("/api/presets/save", { id, name, values, overwrite });
  }
  async deletePreset(id: string, name: string) {
    await this.call("/api/presets/delete", { id, name });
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
