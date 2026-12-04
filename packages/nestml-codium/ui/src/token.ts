// The access token of the server: it comes once, in the link that `nestml-codium` prints (`?t=...`), is kept in the
// browser and is taken out of the address, so that it is not in the history, a bookmark or a shared screenshot. A later
// visit of the plain address uses the one that was kept. The server makes a new token at every start: a kept one that is
// old is refused by the server, and the page says to open the new link.

export const TOKEN_KEY = "nestml-token";
export const NO_TOKEN =
  "This page has no valid access token: open the link that nestml-codium printed when it started (it is new at each start).";

/** Keep the token: for later visits of this address (localStorage), else for this tab; false when neither works. */
function keep(win: Window, token: string): boolean {
  try {
    win.localStorage.setItem(TOKEN_KEY, token);
    return true;
  } catch {
    /* private mode, or storage is off */
  }
  try {
    win.sessionStorage.setItem(TOKEN_KEY, token);
    return true;
  } catch {
    return false;
  }
}

function kept(win: Window): string {
  for (const store of ["localStorage", "sessionStorage"] as const) {
    try {
      const token = win[store].getItem(TOKEN_KEY);
      if (token) return token;
    } catch {
      /* try the next */
    }
  }
  return "";
}

/** Forget a token that the server refused (only that one: another tab may have kept a newer one since). */
export function forgetToken(win: Window, token: string): void {
  for (const store of ["localStorage", "sessionStorage"] as const) {
    try {
      if (win[store].getItem(TOKEN_KEY) === token) win[store].removeItem(TOKEN_KEY);
    } catch {
      /* nothing to forget */
    }
  }
}

/**
 * The token of this page. One in the address wins and is kept, then taken out of the address (without a history entry,
 * the other parts stay); it stays there when the browser keeps nothing, or a reload would lose it.
 */
export function takeToken(win: Window): string {
  const query = new URLSearchParams(win.location.search);
  const given = query.get("t");
  if (!given) return kept(win);
  if (keep(win, given)) {
    query.delete("t");
    const rest = query.toString();
    const { pathname, hash } = win.location;
    win.history.replaceState(win.history.state, "", `${pathname}${rest ? `?${rest}` : ""}${hash}`);
  }
  return given;
}
