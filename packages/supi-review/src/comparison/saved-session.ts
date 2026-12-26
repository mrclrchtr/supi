/** Entries on one path through a saved session. */
export interface SavedBranch {
  has(index: number): boolean;
  /** Entry indexes in parent-first order. */
  indexes(): readonly number[];
  /** The branch entries in parent-first order. */
  entries(): readonly unknown[];
}

/**
 * Saved entries of one session and their branches. A session without any parent links is a single
 * branch in saved order.
 */
export interface SavedSession {
  readonly entries: readonly unknown[];
  /** Everything saved before the entry on its own branch, never on a sibling. */
  before(index: number): SavedBranch;
  /** One branch per tip, from its root to the tip. */
  branches(): readonly SavedBranch[];
}

function linkId(entry: unknown, key: "id" | "parentId"): string | undefined {
  if (typeof entry !== "object" || entry === null) return undefined;
  const value = (entry as Record<string, unknown>)[key];
  return typeof value === "string" ? value : undefined;
}

/** Parent index of each linked entry. Links to entries that were not saved are ignored. */
function parentIndexes(entries: readonly unknown[]): Map<number, number> {
  const indexById = new Map<string, number>();
  for (const [index, entry] of entries.entries()) {
    const id = linkId(entry, "id");
    if (id !== undefined) indexById.set(id, index);
  }
  const parents = new Map<number, number>();
  for (const [index, entry] of entries.entries()) {
    const parentId = linkId(entry, "parentId");
    const parent = parentId === undefined ? undefined : indexById.get(parentId);
    if (parent !== undefined) parents.set(index, parent);
  }
  return parents;
}

/** Add the entry's ancestors. Stops at known entries, so damaged links cannot loop. */
function addAncestors(
  path: Set<number>,
  parents: ReadonlyMap<number, number>,
  index: number,
): Set<number> {
  let current = parents.get(index);
  while (current !== undefined && current !== index && !path.has(current)) {
    path.add(current);
    current = parents.get(current);
  }
  return path;
}

/** Index the branches of one saved session. */
export function savedSession(entries: readonly unknown[]): SavedSession {
  const parents = parentIndexes(entries);
  if (!parents.size && !entries.some((entry) => linkId(entry, "parentId") !== undefined)) {
    const upTo = (end: number): SavedBranch => ({
      has: (index) => index < end,
      indexes: () => Array.from({ length: end }, (_, index) => index),
      entries: () => entries.slice(0, end),
    });
    return {
      entries,
      before: upTo,
      branches: () => (entries.length > 0 ? [upTo(entries.length)] : []),
    };
  }
  const branch = (path: ReadonlySet<number>): SavedBranch => {
    const indexes = () => [...path].reverse();
    return {
      has: (index) => path.has(index),
      indexes,
      entries: () => indexes().map((index) => entries[index]),
    };
  };
  return {
    entries,
    before: (index) => branch(addAncestors(new Set(), parents, index)),
    branches: () => {
      const inner = new Set(parents.values());
      return [...entries.keys()]
        .filter((index) => !inner.has(index))
        .map((tip) => branch(addAncestors(new Set([tip]), parents, tip)));
    },
  };
}

/** Keep the selected entries and the ancestors that link them. */
export function retainLinked<T>(entries: readonly T[], selected: (entry: T) => boolean): T[] {
  const parents = parentIndexes(entries);
  const keep = new Set<number>();
  for (const [index, entry] of entries.entries()) {
    if (selected(entry)) addAncestors(keep, parents, index).add(index);
  }
  return entries.filter((_, index) => keep.has(index));
}
