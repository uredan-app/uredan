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
