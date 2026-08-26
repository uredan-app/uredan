export type TimezoneOption = {
  value: string;
  label: string;
  identifier: string;
};

export type TimezoneOptionGroup = {
  id: string;
  label: string;
  options: TimezoneOption[];
};

const englishSort = new Intl.Collator("en", { sensitivity: "base" });

function readableTimezonePart(value: string): string {
  return value.replaceAll("_", " ");
}

function timezoneParts(timezone: string): { group: string; location: string } {
  if (timezone === "UTC") return { group: "Universal", location: "UTC" };

  const [region, ...locationParts] = timezone.split("/");
  if (!region || locationParts.length === 0) {
    return { group: "Other", location: readableTimezonePart(timezone) };
  }

  return {
    group: readableTimezonePart(region),
    location: locationParts.map(readableTimezonePart).join(" / ")
  };
}

export function timezoneSelectionLabel(timezone: string): string {
  const { group, location } = timezoneParts(timezone);
  return group === "Universal" || group === "Other" ? location : `${location} — ${group}`;
}

export function browserSupportedTimezoneIds(): string[] {
  try {
    return typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  } catch {
    return [];
  }
}

export function buildTimezoneOptionGroups(
  supportedTimezones: readonly string[],
  requiredTimezones: readonly string[] = []
): TimezoneOptionGroup[] {
  const timezones = [...new Set(["UTC", ...supportedTimezones, ...requiredTimezones])].filter(
    Boolean
  );
  const grouped = new Map<string, TimezoneOption[]>();

  for (const timezone of timezones) {
    const { group, location } = timezoneParts(timezone);
    const options = grouped.get(group) ?? [];
    options.push({ value: timezone, label: location, identifier: timezone });
    grouped.set(group, options);
  }

  return [...grouped.entries()]
    .map(([label, options]) => ({
      id: label.toLowerCase().replaceAll(" ", "-"),
      label,
      options: options.sort((left, right) => englishSort.compare(left.label, right.label))
    }))
    .sort((left, right) => {
      if (left.label === "Universal") return -1;
      if (right.label === "Universal") return 1;
      if (left.label === "Other") return 1;
      if (right.label === "Other") return -1;
      return englishSort.compare(left.label, right.label);
    });
}
