export const MAX_LIST_NESTING_DEPTH = 4;

export type ListHierarchyNode = {
  id: string;
  parentListId: string | null;
};

export function childrenByParent(
  lists: readonly ListHierarchyNode[]
): Map<string | null, string[]> {
  const children = new Map<string | null, string[]>();
  for (const list of lists) {
    const siblings = children.get(list.parentListId) ?? [];
    siblings.push(list.id);
    children.set(list.parentListId, siblings);
  }
  return children;
}

export function descendantListIds(
  lists: readonly ListHierarchyNode[],
  rootId: string
): string[] {
  const byParent = childrenByParent(lists);
  const result: string[] = [];
  const stack = [...(byParent.get(rootId) ?? [])].reverse();
  const seen = new Set<string>([rootId]);
  while (stack.length > 0) {
    const id = stack.pop();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
    const nested = byParent.get(id);
    if (nested) stack.push(...[...nested].reverse());
  }
  return result;
}

export function expandListIdsWithDescendants(
  lists: readonly ListHierarchyNode[],
  listIds: readonly string[]
): string[] {
  const expanded: string[] = [];
  const seen = new Set<string>();
  for (const listId of listIds) {
    if (seen.has(listId)) continue;
    seen.add(listId);
    expanded.push(listId);
    for (const descendantId of descendantListIds(lists, listId)) {
      if (seen.has(descendantId)) continue;
      seen.add(descendantId);
      expanded.push(descendantId);
    }
  }
  return expanded;
}

export function listDepth(lists: readonly ListHierarchyNode[], listId: string): number {
  const byId = new Map(lists.map((list) => [list.id, list]));
  let depth = 0;
  let current = byId.get(listId);
  const seen = new Set<string>();
  while (current?.parentListId) {
    if (seen.has(current.id)) return Number.POSITIVE_INFINITY;
    seen.add(current.id);
    const parent = byId.get(current.parentListId);
    if (!parent) break;
    current = parent;
    depth += 1;
  }
  return depth;
}

export function subtreeDepth(lists: readonly ListHierarchyNode[], rootId: string): number {
  const byParent = childrenByParent(lists);
  let deepest = 0;
  const visit = (id: string, depth: number) => {
    deepest = Math.max(deepest, depth);
    for (const childId of byParent.get(id) ?? []) visit(childId, depth + 1);
  };
  visit(rootId, 0);
  return deepest;
}

export function wouldCreateListCycle(
  lists: readonly ListHierarchyNode[],
  listId: string,
  parentListId: string | null
): boolean {
  if (parentListId === null) return false;
  if (parentListId === listId) return true;
  return descendantListIds(lists, listId).includes(parentListId);
}

export function walkListHierarchy<T extends ListHierarchyNode>(lists: readonly T[]): T[] {
  const byId = new Map(lists.map((list) => [list.id, list]));
  const byParent = childrenByParent(lists);
  const result: T[] = [];
  const seen = new Set<string>();

  const visit = (parentId: string | null) => {
    for (const id of byParent.get(parentId) ?? []) {
      if (seen.has(id)) continue;
      const list = byId.get(id);
      if (!list) continue;
      seen.add(id);
      result.push(list);
      visit(id);
    }
  };

  visit(null);
  for (const list of lists) {
    if (seen.has(list.id)) continue;
    const parentMissing = list.parentListId !== null && !byId.has(list.parentListId);
    if (!parentMissing) continue;
    seen.add(list.id);
    result.push(list);
    visit(list.id);
  }
  for (const list of lists) {
    if (seen.has(list.id)) continue;
    seen.add(list.id);
    result.push(list);
    visit(list.id);
  }
  return result;
}

export function effectiveParentListId<T extends ListHierarchyNode>(
  lists: readonly T[],
  list: T
): string | null {
  if (list.parentListId === null) return null;
  return lists.some((candidate) => candidate.id === list.parentListId) ? list.parentListId : null;
}

export function listHierarchyDepth<T extends ListHierarchyNode>(
  lists: readonly T[],
  list: T
): number {
  const parentId = effectiveParentListId(lists, list);
  if (parentId === null) return 0;
  const parent = lists.find((candidate) => candidate.id === parentId);
  return parent ? listHierarchyDepth(lists, parent) + 1 : 0;
}

export function allowedParentListIds<T extends ListHierarchyNode>(
  lists: readonly T[],
  listId: string
): string[] {
  const moving = lists.find((list) => list.id === listId);
  if (!moving) return [];
  const forbidden = new Set([listId, ...descendantListIds(lists, listId)]);
  const subtree = subtreeDepth(lists, listId);
  return lists
    .filter((candidate) => {
      if (forbidden.has(candidate.id)) return false;
      return listDepth(lists, candidate.id) + 1 + subtree <= MAX_LIST_NESTING_DEPTH;
    })
    .map((list) => list.id);
}

export function canNestListUnder<T extends ListHierarchyNode>(
  lists: readonly T[],
  listId: string,
  parentListId: string | null
): boolean {
  if (parentListId === null) return true;
  if (!lists.some((list) => list.id === parentListId)) return false;
  if (wouldCreateListCycle(lists, listId, parentListId)) return false;
  return listDepth(lists, parentListId) + 1 + subtreeDepth(lists, listId) <= MAX_LIST_NESTING_DEPTH;
}

export function previousSiblingId<T extends ListHierarchyNode>(
  lists: readonly T[],
  listId: string
): string | null {
  const current = lists.find((list) => list.id === listId);
  if (!current) return null;
  const parentId = effectiveParentListId(lists, current);
  const siblings = lists.filter((list) => effectiveParentListId(lists, list) === parentId);
  const index = siblings.findIndex((list) => list.id === listId);
  return index > 0 ? (siblings[index - 1]?.id ?? null) : null;
}

export function orderedListsByHierarchy<T extends ListHierarchyNode & { sortKey?: number }>(
  lists: readonly T[]
): T[] {
  const sorted = [...lists].sort((left, right) => {
    const sort = (left.sortKey ?? 0) - (right.sortKey ?? 0);
    return sort === 0 ? left.id.localeCompare(right.id) : sort;
  });
  return walkListHierarchy(sorted);
}

export function siblingLists<T extends ListHierarchyNode>(
  lists: readonly T[],
  listId: string
): T[] {
  const current = lists.find((list) => list.id === listId);
  if (!current) return [];
  const parentId = effectiveParentListId(lists, current);
  return lists.filter((list) => effectiveParentListId(lists, list) === parentId);
}

export function moveListAmongSiblings<T extends ListHierarchyNode>(
  lists: readonly T[],
  listId: string,
  direction: -1 | 1
): T[] {
  const ordered = orderedListsByHierarchy(lists);
  const siblings = siblingLists(ordered, listId);
  const index = siblings.findIndex((list) => list.id === listId);
  const other = siblings[index + direction];
  if (!other) return [...lists];

  const byParent = childrenByParent(ordered);
  const subtreeOf = (id: string): T[] => {
    const node = ordered.find((list) => list.id === id);
    if (!node) return [];
    return [node, ...(byParent.get(id) ?? []).flatMap((childId) => subtreeOf(childId))];
  };
  const moving = subtreeOf(listId);
  const neighbor = subtreeOf(other.id);
  const movingIds = new Set(moving.map((list) => list.id));
  const neighborIds = new Set(neighbor.map((list) => list.id));
  const next: T[] = [];
  let inserted = false;
  for (const list of ordered) {
    if (movingIds.has(list.id) || neighborIds.has(list.id)) {
      if (inserted) continue;
      inserted = true;
      next.push(...(direction === 1 ? [...neighbor, ...moving] : [...moving, ...neighbor]));
      continue;
    }
    next.push(list);
  }
  return next;
}

export function applyListPlacement<T extends ListHierarchyNode>(
  lists: readonly T[],
  listId: string,
  parentListId: string | null,
  beforeListId?: string | null
): T[] {
  if (!canNestListUnder(lists, listId, parentListId)) return [...lists];
  const next = lists.map((list) =>
    list.id === listId ? { ...list, parentListId } : list
  ) as T[];
  const ordered = walkListHierarchy(next);
  const moving = ordered.find((list) => list.id === listId);
  if (!moving) return ordered;
  const without = ordered.filter((list) => list.id !== listId);
  let insertAt = without.length;
  if (beforeListId) {
    const beforeIndex = without.findIndex((list) => list.id === beforeListId);
    if (beforeIndex >= 0) insertAt = beforeIndex;
  } else {
    const siblings = without.filter(
      (list) => effectiveParentListId(without, list) === parentListId
    );
    const lastSibling = siblings.at(-1);
    if (lastSibling) {
      insertAt = without.findIndex((list) => list.id === lastSibling.id) + 1;
    } else if (parentListId) {
      const parentIndex = without.findIndex((list) => list.id === parentListId);
      if (parentIndex >= 0) insertAt = parentIndex + 1;
    }
  }
  without.splice(insertAt, 0, moving);
  return walkListHierarchy(without);
}
