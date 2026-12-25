/** Where each level starts in the corner texture (in cells), and where the triangles start. */
export interface CellSlots {
  level: Record<2 | 3 | 4 | 5 | 6, number>;
  tri: number;
  total: number;
}
