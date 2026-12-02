// The state of a model version, as the model list shows it:
//   sealed     an older version: a newer one exists, so this one is history and opens read-only
//   validated  the newest version passed the check without errors when it was saved
//   draft      the newest version has not passed (it has errors, or was never checked)
// The server keeps "validated" in memory, so after it restarts the newest versions are drafts until saved again.

export type ModelState = "draft" | "validated" | "sealed";

export function versionState(version: number, latest: number, validated: boolean): ModelState {
  if (version < latest) return "sealed";
  return validated ? "validated" : "draft";
}

export const STATE_TITLE: Record<ModelState, string> = {
  draft: "Draft: the newest version has errors or was not checked",
  validated: "Validated: the newest version passed the check",
  sealed: "Sealed: an older version, read-only",
};

/** What the server accepts as a model id (core/workspace.py ID_RE). */
export const MODEL_ID = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
