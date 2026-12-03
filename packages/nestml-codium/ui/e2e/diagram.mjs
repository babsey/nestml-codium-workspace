// The Diagram tab of the right panel: the workflow of the model, built from its text. One page goes through the
// stages in order; what a stage makes for the next ones (the page, helpers) is passed in `c`.
import { overview } from "./diagram-overview.mjs";
import { split } from "./diagram-split.mjs";
import { view } from "./diagram-view.mjs";
import { layout } from "./diagram-layout.mjs";
import { dark } from "./diagram-dark.mjs";

export async function diagram({ browser, server }) {
  const c = { browser, server };
  await overview(c);
  await split(c);
  await view(c);
  await layout(c);
  await dark(c);
}
