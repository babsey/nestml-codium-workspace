// The layout of the diagram with Split off: fixed columns, left to right, each a stack of blocks from the top:
//   inputs and parameters | equations | state | onCondition/onReceive and update | outputs
// An empty column takes no room. The order of the blocks in a column is the order they have in the text.

import { heightOf, widthOf } from "./diagram-layout";
import type { DNode, Diagram } from "./diagram-model";
import type { Placed } from "./diagram-routes";

const COLUMN_GAP = 96; // between columns: room for the arrows
const STACK_GAP = 28; // between the blocks of a column
const EDGE = 24; // the margin

/** The column of a box: 0 inputs and parameters, 1 equations, 2 state, 3 handlers and update, 4 outputs. */
export function columnOf(n: DNode): number {
  if (n.kind === "input" || n.kind === "params") return 0;
  if (n.kind === "state") return 2;
  if (n.kind === "output") return 4;
  return n.id === "blk:equations" ? 1 : 3;
}

export function layoutColumns(d: Diagram): Placed[] {
  const columns = new Map<number, DNode[]>();
  for (const n of d.nodes) columns.set(columnOf(n), [...(columns.get(columnOf(n)) ?? []), n]);
  const order = [...columns.keys()].sort((a, b) => a - b);
  const placed: Placed[] = [];
  let x = EDGE;
  for (const c of order) {
    const nodes = columns.get(c)!;
    const wide = Math.max(...nodes.map(widthOf));
    let y = EDGE;
    for (const n of nodes) {
      const [w, h] = [widthOf(n), heightOf(n)];
      placed.push({ node: n, x: x + (wide - w) / 2, y, w, h });
      y += h + STACK_GAP;
    }
    x += wide + COLUMN_GAP;
  }
  return placed;
}
