// The types of the settings dialog (`/api/setup*`), split from `api.ts`.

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
