export type TaskCardInsertionGeometry = {
  pointerY: number;
  cardTop: number;
  cardHeight: number;
  cardIndex: number;
};

export function taskCardInsertionIndex({
  pointerY,
  cardTop,
  cardHeight,
  cardIndex
}: TaskCardInsertionGeometry): number {
  const midpoint = cardTop + cardHeight / 2;
  return pointerY < midpoint ? cardIndex : cardIndex + 1;
}
