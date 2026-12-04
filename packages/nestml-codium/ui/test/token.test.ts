// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { forgetToken, takeToken, TOKEN_KEY } from "../src/token";

const at = (url: string) => window.history.replaceState({ n: 1 }, "", url);
const address = () => window.location.pathname + window.location.search + window.location.hash;

describe("the access token", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
    at("/");
  });

  it("is kept from the link of the first visit and taken out of the address, without a new history entry", () => {
    at("/iaf/2/?t=abc");
    const length = window.history.length;
    expect(takeToken(window)).toBe("abc");
    expect(address()).toBe("/iaf/2/");
    expect(localStorage.getItem(TOKEN_KEY)).toBe("abc");
    expect(window.history.length).toBe(length);
    expect(window.history.state).toEqual({ n: 1 });
  });

  it("is the kept one on a later visit of the plain address, in a new tab as well", () => {
    at("/?t=abc");
    takeToken(window);
    sessionStorage.clear(); // a new tab
    at("/");
    expect(takeToken(window)).toBe("abc");
  });

  it("leaves the other parts of the address", () => {
    at("/?model=m&t=abc&version=2#x");
    takeToken(window);
    expect(address()).toBe("/?model=m&version=2#x");
  });

  it("is replaced by a newer one from a link: the server made a new one at its start", () => {
    at("/?t=old");
    takeToken(window);
    at("/?t=new");
    expect(takeToken(window)).toBe("new");
    at("/");
    expect(takeToken(window)).toBe("new");
  });

  it("is empty without a link and with nothing kept", () => {
    expect(takeToken(window)).toBe("");
  });

  it("stays in the address when the browser keeps nothing, or a reload would lose it", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    at("/?t=abc");
    expect(takeToken(window)).toBe("abc");
    expect(address()).toBe("/?t=abc");
  });

  it("is kept for the tab only when localStorage is blocked, and is then taken out", () => {
    const set = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k: string, v: string) {
      if (this === window.localStorage) throw new Error("blocked");
      set.call(this, k, v);
    });
    at("/?t=abc");
    expect(takeToken(window)).toBe("abc");
    expect(address()).toBe("/");
    expect(takeToken(window)).toBe("abc");
  });

  it("is forgotten when refused, but not a newer one another tab kept since", () => {
    at("/?t=old");
    takeToken(window);
    localStorage.setItem(TOKEN_KEY, "newer");
    forgetToken(window, "old");
    expect(localStorage.getItem(TOKEN_KEY)).toBe("newer");
    forgetToken(window, "newer");
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
    at("/");
    expect(takeToken(window)).toBe("");
  });
});
