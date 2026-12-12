import { expect, test } from "bun:test";
import { recentBoards, rememberBoardScroll, restoreBoardScroll, type BoardScrollPositions } from "./board-cache";

test("keeps at most three boards, promotes revisits, and remounts evicted boards", () => {
  let recent = [1];
  for (const id of [2, 3, 1, 4]) recent = recentBoards(recent, id);
  expect(recent).toEqual([4, 1, 3]);
  expect(recent.includes(2)).toBe(false);
  recent = recentBoards(recent, 2);
  expect(recent).toEqual([2, 4, 1]);
  expect(recentBoards(recent, 2)).toEqual([2, 4, 1]);
  expect(new Set(recent).size).toBe(3);
  // Filtering the source boards retains their JSX order, independently of recency.
  expect([1, 2, 3, 4].filter(id => recent.includes(id))).toEqual([1, 2, 4]);
});

function scroller(id: string | undefined, left = 0, top = 0) {
  return { dataset: { scrollRestorationId: id }, scrollLeft: left, scrollTop: top } as unknown as HTMLElement;
}

function root(nodes: HTMLElement[]) {
  return { querySelectorAll: () => nodes } as unknown as HTMLElement;
}

test("evicted board and column offsets survive remount and later scrolls replace them", () => {
  const positions: BoardScrollPositions = new Map();
  rememberBoardScroll(scroller("board-1", 390, 160), positions);
  rememberBoardScroll(scroller("board-1-column-todo", 0, 810), positions);
  rememberBoardScroll(scroller("board-2", 20, 90), positions);
  const board = scroller("board-1");
  const column = scroller("board-1-column-todo");
  const newColumn = scroller("board-1-column-done", 0, 15);
  restoreBoardScroll(root([board, column, newColumn]), positions);
  expect([board.scrollLeft, board.scrollTop]).toEqual([390, 160]);
  expect(column.scrollTop).toBe(810);
  expect(newColumn.scrollTop).toBe(15);
  board.scrollLeft = 0;
  board.scrollTop = 240;
  rememberBoardScroll(board, positions);
  const revisited = scroller("board-1");
  restoreBoardScroll(root([revisited]), positions);
  expect([revisited.scrollLeft, revisited.scrollTop]).toEqual([0, 240]);
  expect(positions.get("board-2")).toEqual({ left: 20, top: 90 });
});

test("unidentified nested scrollers do not add retained state", () => {
  const positions: BoardScrollPositions = new Map();
  rememberBoardScroll(scroller(undefined, 10, 20), positions);
  expect(positions.size).toBe(0);
});
