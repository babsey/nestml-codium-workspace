// Which model and version the page shows, and how that changes: the router. It is the URL path, as in nest-codium:
// `/my_neuron/` is the model (its latest version), `/my_neuron/2/` its version 2, `/` no model. A link, the back button
// and a reload all work. The old query links (`/?model=my_neuron&version=2`) are still read. A token that is still in the address
// (`token.ts` takes it out) stays while the path changes. The routes are served as the page itself (static_files.py).

export interface Route {
  id: string | null;
  version: number | null; // null: the latest
}

/** "/net/2/" -> {net, 2}; "/net/" -> {net, null}; "/" -> null (not a route). A first part with a dot is a file. */
export function parsePath(pathname: string): Route | null {
  const parts = pathname.split("/").filter(Boolean);
  if (!parts[0] || parts[0].includes(".") || parts.length > 2) return null;
  let id: string;
  try {
    id = decodeURIComponent(parts[0]);
  } catch {
    return null; // a broken escape
  }
  const version = parts[1] && /^\d+$/.test(parts[1]) && Number(parts[1]) > 0 ? Number(parts[1]) : null;
  return { id, version };
}

export function routePath(route: Route): string {
  return route.id ? `/${encodeURIComponent(route.id)}/${route.version ? `${route.version}/` : ""}` : "/";
}

/** The route of an old query link: `?model=net&version=2`. */
export function parseQuery(search: string): Route {
  const params = new URLSearchParams(search);
  const version = Number(params.get("version"));
  return { id: params.get("model") || null, version: Number.isInteger(version) && version > 0 ? version : null };
}

export const sameRoute = (a: Route, b: Route): boolean => a.id === b.id && a.version === b.version;

export class PathNavigation {
  private readonly listeners: (() => void)[] = [];

  constructor(private readonly win: Window) {
    win.addEventListener("popstate", () => this.fire()); // back and forward
  }

  current(): Route {
    return parsePath(this.win.location.pathname) ?? parseQuery(this.win.location.search);
  }

  /** Show another model or version: the address changes (the back button returns) and the listeners run. */
  go(route: Route): void {
    if (sameRoute(route, this.current())) return;
    this.win.history.pushState(null, "", this.addressOf(route));
    this.fire();
  }

  /** Note what is shown now, without a history entry and without telling anyone. */
  replace(route: Route): void {
    this.win.history.replaceState(null, "", this.addressOf(route));
  }

  onChange(listener: () => void): void {
    this.listeners.push(listener);
  }

  private addressOf(route: Route): string {
    const token = new URLSearchParams(this.win.location.search).get("t"); // the old query parts are dropped
    return routePath(route) + (token ? `?t=${encodeURIComponent(token)}` : "");
  }

  private fire(): void {
    for (const listener of this.listeners) listener();
  }
}
