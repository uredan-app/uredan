import { createHash } from "node:crypto";

export function calendarExternalIdHash(kind: "calendar" | "event" | "instance", value: string) {
  return createHash("sha256")
    .update(`${kind}\0${value.normalize("NFC")}`, "utf8")
    .digest("hex");
}
