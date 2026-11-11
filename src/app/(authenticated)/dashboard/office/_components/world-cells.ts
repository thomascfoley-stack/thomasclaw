// The tile size and the cell kinds of the office map, shared by the layout
// and the passes that dress it.

export const TILE = 16;

export const CELL_WALL = 1;
export const CELL_FLOOR = 2;
export const CELL_FENCE = 3;
// Ground outside the building and the fence: drawn, never walked on.
export const CELL_OUT = 4;
