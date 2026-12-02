// The sizes of a block (the update block, a handler): one box whose rows are the lines of the block. Shared by the layout,
// which needs them to place the box and to attach an arrow to a row, and the SVG, which draws them.

import type { DNode } from "./diagram-model";

export const BLOCK_W = 364;
export const ROW_H = 24;
export const BLOCK_TITLE_H = 28; // the title bar, for a block that has a title
export const BLOCK_PAD = 6;
export const INDENT = 16; // how far a row is moved in for each level of nesting

/** Where the first row of a block starts, from the top of the box. */
export const rowsTop = (n: DNode): number => (n.title ? BLOCK_TITLE_H : BLOCK_PAD);

/** The middle of row *k* of a block, from the top of the box: where an arrow to that line ends. */
export const rowCentre = (n: DNode, k: number): number => rowsTop(n) + k * ROW_H + ROW_H / 2;

export const blockHeight = (n: DNode): number => rowsTop(n) + (n.rows?.length ?? 0) * ROW_H + BLOCK_PAD;

export const CODE_CHAR_W = 7.3; // a character of the code font (12 px monospace)
export const CODE_PAD = 12; // from the edge of a box with code in it to the code
export const CODE_MAX_CHARS = 60; // a longer line is cut in the box (a click goes to the whole line in the editor)
