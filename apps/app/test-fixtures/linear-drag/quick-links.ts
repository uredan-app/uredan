// Already configured synthetic account: exercising capture must not trigger
// the unrelated one-time migration of device quick links into account state.
export const configuredQuickLinks = {
  configured: true,
  preference: {
    version: 1 as const,
    items: [
      { id: "smart:all" as const, dividerAbove: false, displayEmptyDays: true },
      { id: "smart:today" as const, dividerAbove: false, displayEmptyDays: true },
      { id: "smart:important" as const, dividerAbove: false, displayEmptyDays: true },
      { id: "source:braindump" as const, dividerAbove: false, displayEmptyDays: true }
    ],
    visible: true
  }
};
