const POSITION_WIDTH = 40;
const POSITION_MAX = BigInt("9".repeat(POSITION_WIDTH));
const LEGACY_SORT_KEY_SCALE = 1_000_000_000_000n;
const POSITION_BOUNDARY_RESERVE = 1_000_000n;
const MAX_LEGACY_SORT_KEY = Number(
  (POSITION_MAX - POSITION_BOUNDARY_RESERVE) / LEGACY_SORT_KEY_SCALE
);

export const POSITION_KEY_PATTERN = /^\d{40}$/;

export function positionKeyFromLegacySortKey(sortKey: number): string {
  if (!Number.isFinite(sortKey)) {
    throw new Error("Legacy task sort keys must be finite.");
  }

  const scaled =
    sortKey < 0
      ? BigInt(
          Math.round(
            Number(POSITION_BOUNDARY_RESERVE) +
              ((Math.atan(sortKey) + Math.PI / 2) / (Math.PI / 2)) *
                Number(LEGACY_SORT_KEY_SCALE - 2n * POSITION_BOUNDARY_RESERVE)
          )
        )
      : sortKey >= MAX_LEGACY_SORT_KEY
        ? POSITION_MAX - POSITION_BOUNDARY_RESERVE
        : BigInt(Math.round(sortKey * Number(LEGACY_SORT_KEY_SCALE)));
  const bounded =
    sortKey < 0 ? scaled : scaled < LEGACY_SORT_KEY_SCALE ? LEGACY_SORT_KEY_SCALE : scaled;

  return bounded.toString().padStart(POSITION_WIDTH, "0");
}

export function legacySortKeyFromPositionKey(positionKey: string): number {
  if (!POSITION_KEY_PATTERN.test(positionKey)) {
    throw new Error("Task position keys must contain exactly 40 decimal digits.");
  }

  return Number(BigInt(positionKey)) / Number(LEGACY_SORT_KEY_SCALE);
}
