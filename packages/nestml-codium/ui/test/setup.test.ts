// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FetchStatus, SetupReport } from "../src/api";
import { DISMISSED_KEY, SetupDialog } from "../src/setup-dialog";
import {
  buttonTitle,
  fetchAction,
  logText,
  overallTone,
  rows,
  settingsChanges,
  settingsFields,
} from "../src/setup-state";

const idle: FetchStatus = { state: "idle", log: [], error: null, started_at: null, finished_at: null, result: null };
const report = (over: Partial<SetupReport> = {}): SetupReport => ({
  attention: false,
  engine: {
    ok: true,
    python: "/usr/bin/python3",
    version: "9.0.1",
    ready: true,
    supported: true,
    minimum: "9.0",
    source: "default",
    message: "NESTML 9.0.1.",
  },
  docs: { ok: true, folder: "/d/docs", models: 30, reference: ["language", "functions"], message: "30 model docs." },
  library: { ok: true, folder: "/d/lib", total: 40, by_kind: { neurons: 30, synapses: 10 }, message: "30 neurons." },
  locations: {
    workspace: { path: "/d/models", source: "default" },
    library: { path: "/d/lib", source: "default" },
    docs: { path: "/d/docs", source: "settings file" },
    port: { value: 8766, source: "default" },
    engine: { python: null, source: "default" },
    settings_file: { path: "/c/settings.json", found: false },
    problems: [],
  },
  fetches: { docs: idle, library: idle },
  ...over,
});
const missing = (r: SetupReport): SetupReport => ({
  ...r,
  docs: { ...r.docs, ok: false, models: 0, message: "The docs are not fetched." },
  library: { ...r.library, ok: false, total: 0, by_kind: {}, message: "The library is empty." },
});

describe("the rows of the report", () => {
  it("are the engine, the docs and the library, each with a fetch button for the last two, and the settings file", () => {
    const list = rows(report());
    expect(list.map((r) => r.id)).toEqual(["engine", "docs", "library", "files"]);
    expect(list.map((r) => r.fetch)).toEqual([undefined, "docs", "library", undefined]);
    expect(list[0].details[0]).toBe("Python: /usr/bin/python3 (default)");
    expect(list[3].message).toBe("/c/settings.json (not there yet; Save below creates it).");
    expect(rows(report({ locations: null })).map((r) => r.id)).toEqual(["engine", "docs", "library"]);
  });

  it("are tone ok, warn for docs and library that are not fetched and error for an engine that cannot be used", () => {
    expect(rows(report()).map((r) => r.tone)).toEqual(["ok", "ok", "ok", "ok"]);
    expect(rows(missing(report())).map((r) => r.tone)).toEqual(["ok", "warn", "warn", "ok"]);
    const broken = report({ engine: { ...report().engine, ok: false } });
    expect(rows(broken)[0].tone).toBe("error");
    const problem = report();
    problem.locations!.problems = ["port: not a usable value, ignored"];
    expect(rows(problem)[3]).toMatchObject({ tone: "warn", details: ["Settings: port: not a usable value, ignored"] });
  });

  it("give the button the worst tone and say it in its title", () => {
    expect(overallTone(report())).toBe("ok");
    expect(overallTone(missing(report()))).toBe("warn");
    expect(overallTone(report({ engine: { ...report().engine, ok: false } }))).toBe("error");
    expect(buttonTitle(report())).toContain("ready");
    expect(buttonTitle(missing(report()))).toBe("Settings: something needs attention");
    expect(buttonTitle(report({ engine: { ...report().engine, ok: false } }))).toBe("Settings: NESTML needs attention");
    expect(buttonTitle(null)).toContain("could not check");
  });
});

describe("the fetch buttons and logs", () => {
  const running = { ...idle, state: "running" as const, log: ["a"] };
  it("say Fetch, Fetch again when there is something, and Fetching… while it runs", () => {
    expect(fetchAction("docs", missing(report()), idle)).toEqual({ enabled: true, label: "Fetch docs" });
    expect(fetchAction("library", report(), idle)).toEqual({ enabled: true, label: "Fetch library again" });
    expect(fetchAction("docs", report(), running)).toEqual({ enabled: false, label: "Fetching…" });
  });
  it("show the log and the error, and nothing for a fetch that was not made", () => {
    expect(logText(idle)).toBe("");
    expect(logText(null)).toBe("");
    expect(logText({ ...idle, state: "done", log: ["one", "two"] })).toBe("one\ntwo");
    expect(logText({ ...idle, state: "error", log: ["one"], error: "OSError: no network" })).toBe(
      "one\nError: OSError: no network",
    );
  });
});

describe("the settings that can be edited", () => {
  it("are the port and the three folders, and none when it is not the app", () => {
    expect(settingsFields(report()).map((f) => [f.key, f.value, f.source])).toEqual([
      ["port", "8766", "default"],
      ["workspace", "/d/models", "default"],
      ["library_dir", "/d/lib", "default"],
      ["docs_dir", "/d/docs", "settings file"],
    ]);
    expect(settingsFields(report({ locations: null }))).toEqual([]);
    expect(settingsFields(null)).toEqual([]);
  });
  it("send only what changed: the port as a number, a blank as the default", () => {
    const fields = settingsFields(report());
    expect(settingsChanges(fields, {})).toEqual({});
    expect(settingsChanges(fields, { port: "8766", docs_dir: " /d/docs " })).toEqual({});
    expect(settingsChanges(fields, { port: "9001", docs_dir: "", library_dir: "/x/lib" })).toEqual({
      port: 9001,
      docs_dir: null,
      library_dir: "/x/lib",
    });
  });
});

describe("the dialog", () => {
  const backend = {
    setup: vi.fn(),
    saveSettings: vi.fn(),
    startFetch: vi.fn(),
    fetchStatus: vi.fn(),
  };
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  const make = async (r: SetupReport) => {
    backend.setup.mockResolvedValue(r);
    const dialog = new SetupDialog(backend as never);
    await dialog.start();
    return dialog;
  };
  const button = () => document.getElementById("setup") as HTMLButtonElement;
  const box = () => document.getElementById("setup-dialog") as HTMLDialogElement;
  const rowIds = () => [...document.querySelectorAll<HTMLElement>(".setup-row")].map((r) => r.dataset.row);

  /** The page as it is on a load: the elements are new, what the tab remembers (sessionStorage) is not. */
  const mount = () => {
    document.body.innerHTML = `<button id="setup" data-tone=""></button>
      <dialog id="setup-dialog"><div id="setup-rows"></div><p id="setup-notice" hidden></p>
      <form id="setup-settings" hidden></form>
      <button id="setup-recheck"></button><button id="setup-close"></button></dialog>`;
    for (const d of document.querySelectorAll("dialog")) {
      d.show = () => d.setAttribute("open", "");
      d.close = () => d.removeAttribute("open");
    }
  };
  beforeEach(() => {
    sessionStorage.clear();
    Object.values(backend).forEach((m) => m.mockReset());
    mount();
  });
  afterEach(() => vi.useRealTimers());

  it("takes the colour and the title of its button from the report and draws a row for each thing", async () => {
    await make(missing(report()));
    expect(button().dataset.tone).toBe("warn");
    expect(button().getAttribute("aria-label")).toBe("Settings: something needs attention");
    expect(rowIds()).toEqual(["engine", "docs", "library", "files"]);
    expect(box().open).toBe(false); // docs and library that are not fetched do not open it by themselves
    expect(document.querySelectorAll(".setup-fetch")).toHaveLength(2);
  });

  it("opens by itself once when NESTML cannot be used, and not again in the tab after it was closed", async () => {
    const bad = report({
      attention: true,
      engine: { ...report().engine, ok: false, message: "pynestml cannot be imported" },
    });
    await make(bad);
    expect(box().open).toBe(true);
    expect(document.querySelector(".setup-row[data-row=engine]")?.textContent).toContain("pynestml cannot be imported");
    document.getElementById("setup-close")!.click();
    expect(box().open).toBe(false);
    expect(sessionStorage.getItem(DISMISSED_KEY)).toBe("1");
    mount(); // a reload of the tab
    await make(bad);
    expect(box().open).toBe(false);
    button().click(); // the button opens it whenever the user wants
    expect(box().open).toBe(true);
    button().click();
    expect(box().open).toBe(false);
  });

  it("says so, and keeps the button warning, when the report cannot be had", async () => {
    backend.setup.mockRejectedValue(new Error("server gone"));
    await new SetupDialog(backend as never).start();
    expect(button().dataset.tone).toBe("warn");
    expect(document.getElementById("setup-notice")?.textContent).toBe("Could not check the setup: server gone");
    expect(rowIds()).toEqual([]);
  });

  it("starts a fetch, shows its log while it runs and asks again what is ready when it is done", async () => {
    vi.useFakeTimers();
    await make(missing(report()));
    const running: FetchStatus = { ...idle, state: "running", log: ["fetching the docs …"] };
    backend.startFetch.mockResolvedValue(running);
    backend.fetchStatus.mockResolvedValue({
      ...running,
      state: "done",
      log: ["fetching the docs …", "done: 30 model docs"],
    });
    backend.setup.mockResolvedValue(report());
    (document.querySelector("button[data-fetch=docs]") as HTMLButtonElement).click();
    await flush();
    expect(backend.startFetch).toHaveBeenCalledWith("docs");
    expect(document.querySelector("[data-row=docs] .setup-log")?.textContent).toBe("fetching the docs …");
    expect((document.querySelector("button[data-fetch=docs]") as HTMLButtonElement).disabled).toBe(true);
    expect(document.querySelector("button[data-fetch=docs]")?.textContent).toBe("Fetching…");
    expect((document.querySelector("button[data-fetch=library]") as HTMLButtonElement).disabled).toBe(false); // its own
    await vi.advanceTimersByTimeAsync(1100);
    expect(backend.fetchStatus).toHaveBeenCalledWith("docs");
    expect(backend.setup).toHaveBeenCalledTimes(2); // the report was asked for again
    expect(button().dataset.tone).toBe("ok");
    expect(document.querySelector("button[data-fetch=docs]")?.textContent).toBe("Fetch docs again");
  });

  it("says why a fetch could not start", async () => {
    await make(missing(report()));
    backend.startFetch.mockRejectedValue(new Error("a library fetch is already running"));
    (document.querySelector("button[data-fetch=library]") as HTMLButtonElement).click();
    await flush();
    expect(document.getElementById("setup-notice")?.textContent).toBe(
      "Could not start the fetch: a library fetch is already running",
    );
  });

  it("shows the settings as fields, saves only what changed, and says it applies at the next start", async () => {
    await make(report());
    const form = document.getElementById("setup-settings") as HTMLFormElement;
    expect(form.hidden).toBe(false);
    const field = (name: string) => form.querySelector(`input[name=${name}]`) as HTMLInputElement;
    expect(field("port").type).toBe("number");
    expect(field("library_dir").value).toBe("/d/lib");
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    await flush();
    expect(backend.saveSettings).not.toHaveBeenCalled();
    expect(document.getElementById("setup-notice")?.textContent).toBe("Nothing changed.");
    field("port").value = "9001";
    field("docs_dir").value = "";
    backend.saveSettings.mockResolvedValue({ restart_needed: true });
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    await flush();
    expect(backend.saveSettings).toHaveBeenCalledWith({ port: 9001, docs_dir: null });
    expect(document.getElementById("setup-notice")?.textContent).toBe(
      "Saved. It applies the next time nestml-codium starts.",
    );
  });

  it("says why settings were not saved, and has no form when the server is not the app", async () => {
    await make(report());
    const form = document.getElementById("setup-settings") as HTMLFormElement;
    (form.querySelector("input[name=port]") as HTMLInputElement).value = "80";
    backend.saveSettings.mockRejectedValue(new Error("the port must be between 1024 and 65535"));
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    await flush();
    expect(document.getElementById("setup-notice")?.textContent).toBe(
      "Not saved: the port must be between 1024 and 65535",
    );
    await make(report({ locations: null }));
    expect((document.getElementById("setup-settings") as HTMLFormElement).hidden).toBe(true);
  });

  it("puts text in through textContent only", async () => {
    const r = report();
    r.engine.message = "<img src=x onerror=alert(1)>";
    await make(r);
    expect(document.querySelector("#setup-rows img")).toBeNull();
    expect(document.querySelector("[data-row=engine]")?.textContent).toContain("<img src=x");
  });
});
