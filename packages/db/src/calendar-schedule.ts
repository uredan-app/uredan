import { sql, type SQLWrapper } from "drizzle-orm";

import { calendarConnections } from "./schema";

const period = sql`interval '15 minutes'`;

// Use the strictly following UTC quarter-hour. Allow at least one full
// worker minute after a late claim or confirmation, without exceeding 15m.
export function nextRoutineCalendarCheck(at: SQLWrapper) {
  return sql<Date>`greatest(
    date_bin(${period}, ${at}, 'epoch'::timestamptz) + ${period},
    ${at} + interval '1 minute'
  )`;
}

// Claims and the wakeup projection must use the same deadline. Discovery
// records the real claim time, even on failure. Keep recovery on its old timer.
const last = calendarConnections.lastDiscoveredAt;
export const calendarDiscoveryDeadline = sql<Date>`case
  when ${last} is null then 'epoch'::timestamptz
  when ${calendarConnections.status} = 'healthy' then ${nextRoutineCalendarCheck(last)}
  else ${last} + ${period}
end`;
