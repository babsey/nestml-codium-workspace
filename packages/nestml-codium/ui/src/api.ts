export interface Finding {
  severity: "error" | "warning" | "info";
  code: string;
  message: string;
  line?: number;
  column?: number;
}
export interface ModelInfo { id: string; latest: number }
export interface ModelDoc { id: string; version: number; code: string; validated: boolean }
export interface Completion { label: string; type: string; detail: string }

export class ApiError extends Error {
  constructor(public status: number, public kind: string, message: string, public diff?: string) {
    super(message);
  }
}

/** Backend interface: HTTP today, an MCP App transport later (same shape, see PLAN.md). */
export interface Backend {
  models(): Promise<ModelInfo[]>;
  model(id: string, version?: number): Promise<ModelDoc>;
  check(code: string): Promise<Finding[]>;
  save(id: string, code: string, baseVersion?: number): Promise<{ id: string; version: number }>;
  completions(prefix: string): Promise<Completion[]>;
  hover(word: string): Promise<string | null>;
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
    const env = await res.json();
    if (!env.ok) throw new ApiError(res.status, env.kind, env.message, env.diff);
    return env.data as T;
  }

  models() { return this.call<ModelInfo[]>("/api/models"); }
  model(id: string, version?: number) {
    const q = version === undefined ? "" : `?version=${version}`;
    return this.call<ModelDoc>(`/api/models/${encodeURIComponent(id)}${q}`);
  }
  check(code: string) { return this.call<Finding[]>("/api/check", { code }); }
  save(id: string, code: string, baseVersion?: number) {
    return this.call<{ id: string; version: number }>("/api/save", { id, code, base_version: baseVersion });
  }
  completions(prefix: string) {
    return this.call<Completion[]>(`/api/completions?prefix=${encodeURIComponent(prefix)}`);
  }
  hover(word: string) { return this.call<string | null>(`/api/hover?word=${encodeURIComponent(word)}`); }
  async reportState(state: Record<string, unknown>) { await this.call("/api/state", state); }
}
