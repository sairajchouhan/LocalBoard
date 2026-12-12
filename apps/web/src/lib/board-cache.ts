/** Most recent first; revisiting a mounted board protects it from the next eviction. */
export function recentBoards(recent: readonly number[], active: number): number[] {
  return [active, ...recent.filter((id) => id !== active)].slice(0, 3);
}

export type BoardScrollPositions = Map<string, { left: number; top: number }>;

export function rememberBoardScroll(node: HTMLElement, positions: BoardScrollPositions) {
  const id = node.dataset.scrollRestorationId;
  if (id) positions.set(id, { left: node.scrollLeft, top: node.scrollTop });
}

export function restoreBoardScroll(root: HTMLElement, positions: BoardScrollPositions) {
  for (const node of root.querySelectorAll<HTMLElement>("[data-scroll-restoration-id]")) {
    const position = positions.get(node.dataset.scrollRestorationId!);
    if (position) {
      node.scrollLeft = position.left;
      node.scrollTop = position.top;
    }
  }
}
