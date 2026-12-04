// What the report of the settings dialog means for the user: a row for each thing, one tone for the header button, and
// what each fetch button says and may do. Pure functions: the DOM code is `setup-dialog.ts`.

import type { FetchName, FetchStatus, SettingsKey, SetupReport } from "./api";

export type Tone = "ok" | "warn" | "error";

export interface Row {
  id: "engine" | "docs" | "library" | "files";
  title: string;
  tone: Tone;
  message: string;
  details: string[];
  fetch?: FetchName; // the row has a button that fetches it
}

export const POLL_MS = 1000; // how often a running fetch is asked for its log

export function rows(report: SetupReport): Row[] {
  const { engine, docs, library, locations } = report;
  const files: Row[] = locations
    ? [
        {
          id: "files",
          title: "Settings file",
          tone: locations.problems.length ? "warn" : "ok",
          message: `${locations.settings_file.path}${
            locations.settings_file.found ? "." : " (not there yet; Save below creates it)."
          }`,
          details: locations.problems.map((text) => `Settings: ${text}`),
        },
      ]
    : [];
  return [
    {
      id: "engine",
      title: "NESTML engine",
      tone: engine.ok ? "ok" : "error",
      message: engine.message,
      details: [`Python: ${engine.python} (${engine.source})`, `Minimum NESTML release: ${engine.minimum}`],
    },
    {
      id: "docs",
      title: "NESTML docs",
      tone: docs.ok ? "ok" : "warn",
      message: docs.message,
      details: [`Folder: ${docs.folder}`],
      fetch: "docs",
    },
    {
      id: "library",
      title: "NESTML library",
      tone: library.ok ? "ok" : "warn",
      message: library.message,
      details: [`Folder: ${library.folder}`],
      fetch: "library",
    },
    ...files,
  ];
}

const RANK: Record<Tone, number> = { ok: 0, warn: 1, error: 2 };

/** The worst tone of the rows: the colour of the header button. */
export function overallTone(report: SetupReport): Tone {
  return rows(report).reduce<Tone>((worst, row) => (RANK[row.tone] > RANK[worst] ? row.tone : worst), "ok");
}

export function buttonTitle(report: SetupReport | null): string {
  if (!report) return "Settings: could not check NESTML, the docs and the library";
  const tone = overallTone(report);
  if (tone === "ok") return "Settings: NESTML, the docs and the library are ready";
  return tone === "error" ? "Settings: NESTML needs attention" : "Settings: something needs attention";
}

export const isFetching = (status: FetchStatus | null | undefined): boolean => status?.state === "running";

export interface FetchAction {
  enabled: boolean;
  label: string;
}

const NOUN: Record<FetchName, string> = { docs: "docs", library: "library" };

/** A fetch button: "Fetch docs", "Fetch docs again" when there are some, "Fetching…" while it runs. */
export function fetchAction(what: FetchName, report: SetupReport, status: FetchStatus | null): FetchAction {
  const have = what === "docs" ? report.docs.ok : report.library.ok;
  if (isFetching(status)) return { enabled: false, label: "Fetching…" };
  return { enabled: true, label: `Fetch ${NOUN[what]}${have ? " again" : ""}` };
}

/** The log of a fetch, and its error if it failed. Empty when there is nothing to show. */
export function logText(status: FetchStatus | null | undefined): string {
  if (!status || status.state === "idle") return "";
  const lines = [...status.log];
  if (status.state === "error" && status.error) lines.push(`Error: ${status.error}`);
  return lines.join("\n");
}

export interface SettingsField {
  key: SettingsKey;
  label: string;
  value: string;
  source: string;
}

/** The settings the page may edit (the port and the folders; never the interpreter). Empty when it is not the app. */
export function settingsFields(report: SetupReport | null): SettingsField[] {
  const places = report?.locations;
  if (!places) return [];
  return [
    { key: "port", label: "Port", value: String(places.port.value), source: places.port.source },
    { key: "workspace", label: "Models folder", value: places.workspace.path, source: places.workspace.source },
    { key: "library_dir", label: "Library folder", value: places.library.path, source: places.library.source },
    { key: "docs_dir", label: "Docs folder", value: places.docs.path, source: places.docs.source },
  ];
}

/**
 * What to send: only the fields the user changed. A blank field means "the default" (null); the port goes as a number.
 * Nothing is sent when nothing changed (the result is empty).
 */
export function settingsChanges(
  fields: SettingsField[],
  typed: Record<string, string>,
): Partial<Record<SettingsKey, string | number | null>> {
  const out: Partial<Record<SettingsKey, string | number | null>> = {};
  for (const field of fields) {
    const text = (typed[field.key] ?? field.value).trim();
    if (text === field.value) continue;
    out[field.key] = text === "" ? null : field.key === "port" ? Number(text) : text;
  }
  return out;
}
