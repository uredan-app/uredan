const POSITION_WIDTH = 40;
const POSITION_MAX = BigInt("9".repeat(POSITION_WIDTH));
const LEGACY_SORT_KEY_SCALE = 1_000_000_000_000n;
const DEFAULT_POSITION_STEP = 1024n * LEGACY_SORT_KEY_SCALE;
const POSITION_BOUNDARY_RESERVE = 1_000_000n;
const MAX_LEGACY_SORT_KEY = Number(
  (POSITION_MAX - POSITION_BOUNDARY_RESERVE) / LEGACY_SORT_KEY_SCALE
);

export const POSITION_KEY_PATTERN = /^\d{40}$/;

function parsePositionKey(value: string): bigint {
  if (!POSITION_KEY_PATTERN.test(value)) {
    throw new Error("Task position keys must contain exactly 40 decimal digits.");
  }

  return BigInt(value);
}

export function formatPositionKey(value: bigint): string {
  if (value < 0n || value > POSITION_MAX) {
    throw new Error("Task position key is outside the supported range.");
  }

  return value.toString().padStart(POSITION_WIDTH, "0");
}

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
  return formatPositionKey(
    sortKey < 0 || scaled >= LEGACY_SORT_KEY_SCALE ? scaled : LEGACY_SORT_KEY_SCALE
  );
}

export function positionKeyBetween(
  previousPositionKey: string | null,
  nextPositionKey: string | null
): string | null {
  const lower = previousPositionKey === null ? 0n : parsePositionKey(previousPositionKey);
  const upper = nextPositionKey === null ? POSITION_MAX : parsePositionKey(nextPositionKey);

  if (lower >= upper) {
    throw new Error("Task position bounds are not ordered.");
  }

  if (upper - lower <= 1n) return null;

  // Keep ordinary append operations close to the legacy numeric sort-key
  // scale during the additive dual-write rollout. Midpoint insertion remains
  // available for exact placement between neighbors.
  if (nextPositionKey === null) {
    const appended = lower + DEFAULT_POSITION_STEP;
    return appended < upper ? formatPositionKey(appended) : null;
  }

  return formatPositionKey(lower + (upper - lower) / 2n);
}

export function comparePositionKeys(left: string, right: string): number {
  return left === right ? 0 : left < right ? -1 : 1;
}
