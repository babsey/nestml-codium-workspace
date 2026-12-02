// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { PathNavigation, parsePath, parseQuery, routePath } from "../src/navigation";

describe("parsePath", () => {
  it("reads a model and an optional version", () => {
    expect(parsePath("/iaf/")).toEqual({ id: "iaf", version: null });
    expect(parsePath("/iaf/3/")).toEqual({ id: "iaf", version: 3 });
    expect(parsePath("/iaf")).toEqual({ id: "iaf", version: null });
  });
  it("is not a route for the root, a file or a path that is too deep", () => {
    expect(parsePath("/")).toBeNull();
    expect(parsePath("/app.js")).toBeNull();
    expect(parsePath("/a/1/2/")).toBeNull();
    expect(parsePath("/%E0%A4%A/")).toBeNull();
  });
  it("ignores a version that is not a positive number", () => {
    expect(parsePath("/iaf/x/")).toEqual({ id: "iaf", version: null });
    expect(parsePath("/iaf/0/")).toEqual({ id: "iaf", version: null });
  });
});

describe("routePath", () => {
  it("is the inverse, with the id escaped", () => {
    expect(routePath({ id: "iaf", version: null })).toBe("/iaf/");
    expect(routePath({ id: "iaf", version: 2 })).toBe("/iaf/2/");
    expect(routePath({ id: "a b", version: null })).toBe("/a%20b/");
    expect(routePath({ id: null, version: null })).toBe("/");
  });
});

describe("parseQuery", () => {
  it("reads an old link", () => {
    expect(parseQuery("?t=x&model=iaf&version=2")).toEqual({ id: "iaf", version: 2 });
    expect(parseQuery("?t=x")).toEqual({ id: null, version: null });
  });
});

describe("PathNavigation", () => {
  it("pushes the path, keeps the token and tells the listeners", () => {
    window.history.replaceState(null, "", "/?t=tok&model=old");
    const nav = new PathNavigation(window);
    expect(nav.current()).toEqual({ id: "old", version: null });
    const seen = vi.fn();
    nav.onChange(seen);
    nav.go({ id: "iaf", version: 2 });
    expect(window.location.pathname + window.location.search).toBe("/iaf/2/?t=tok");
    expect(seen).toHaveBeenCalledTimes(1);
    nav.go({ id: "iaf", version: 2 }); // the same route: nothing happens
    expect(seen).toHaveBeenCalledTimes(1);
  });
  it("replaces without telling anyone", () => {
    window.history.replaceState(null, "", "/a/?t=tok");
    const nav = new PathNavigation(window);
    const seen = vi.fn();
    nav.onChange(seen);
    nav.replace({ id: "b", version: null });
    expect(window.location.pathname).toBe("/b/");
    expect(seen).not.toHaveBeenCalled();
  });
});
