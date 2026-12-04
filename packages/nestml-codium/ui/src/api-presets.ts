// The type of a parameter preset (`/api/presets*`).

/** Named values of the `parameters` block, as written: `{ tau_m: "10 ms" }`. */
export interface Preset {
  name: string;
  values: Record<string, string>;
}
