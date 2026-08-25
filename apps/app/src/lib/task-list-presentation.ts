import type { TaskListColorToken, TaskListIconName } from "@uredan/ui";

export type TaskListPresentation = {
  name: string;
  icon?: TaskListIconName | null;
  colorToken?: TaskListColorToken | null;
  customIconUrl?: string | null;
};

/**
 * Keeps the complete List identity together when adapting List metadata to task projections.
 * The custom image is presentation-only, but dropping it makes individual renderers silently
 * replace the owner's chosen identity with the curated fallback glyph.
 */
export function taskListIdentityProps(list?: TaskListPresentation | null) {
  return {
    listName: list?.name ?? null,
    listIcon: list?.icon ?? null,
    listColorToken: list?.colorToken ?? null,
    listCustomIconUrl: list?.customIconUrl ?? null
  };
}
