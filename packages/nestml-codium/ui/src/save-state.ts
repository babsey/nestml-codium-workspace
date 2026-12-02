// Which save buttons are enabled, as in nest-codium:
//   Save          rewrites the newest version in place (or creates the model's first version): only while there is
//                 something to save, and never on an older version (those are read-only);
//   New version   keeps the version there is and saves the text as the next one, with or without edits.

export interface SaveFacts {
  saved: boolean; // the model has a version in the workspace (not a new or library model)
  readOnly: boolean; // an older version is open
  dirty: boolean; // the text differs from what was loaded or saved
  renamed: boolean; // the name box holds another name than the saved model's (Save would make a new model)
}

export function saveState(f: SaveFacts): { save: boolean; newVersion: boolean } {
  return {
    save: !f.readOnly && (!f.saved || f.dirty || f.renamed),
    newVersion: f.saved && !f.readOnly,
  };
}

/** Does a Save rewrite the open version (true), or make a new version (false)? */
export function savesInPlace(f: {
  saved: boolean;
  renamed: boolean;
  hasHash: boolean;
  asNewVersion: boolean;
}): boolean {
  return f.saved && !f.renamed && f.hasHash && !f.asNewVersion;
}
