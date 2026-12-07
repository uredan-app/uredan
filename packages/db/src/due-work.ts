import { sql, type SQL } from "drizzle-orm";

import { getDb } from "./client";

const reminderScheduleLock = sql`hashtextextended('uredan-reminder-schedule', 0)`;

export async function lockReminderScheduleWrite(transaction: {
  execute(query: SQL): PromiseLike<unknown>;
}): Promise<void> {
  await transaction.execute(sql`select pg_advisory_xact_lock_shared(${reminderScheduleLock})`);
}

/**
 * The projection supplies a lower bound. An in-flight claim can still
 * release its lease early. Keep checking while that claim is potentially due.
 */
export async function nextReminderWakeup(through: Date, database = getDb()): Promise<Date | null> {
  return database.transaction(async (transaction) => {
    const { rows } = await transaction.execute<{ locked: boolean }>(
      sql`select pg_try_advisory_xact_lock(${reminderScheduleLock}) as locked`
    );
    // A pre-commit wakeup may have raced this sweep. Keep it due until
    // we can take a snapshot after the writer's transaction has finished.
    if (!rows[0]?.locked) return new Date(0);

    const result = await transaction.execute<{ wakeup_ms: number | null }>(sql`
      select (extract(epoch from min(greatest(resolved_at, next_delivery_attempt_at))) * 1000)
        ::double precision as wakeup_ms
      from task_reminders
      where status = 'scheduled' and resolved_at <= ${through}
    `);
    const wakeup = result.rows[0]?.wakeup_ms;
    return wakeup == null ? null : new Date(Math.floor(wakeup));
  });
}

/** Earliest possible event sync, CalendarList refresh, or watch renewal. */
export async function nextCalendarWakeup(
  discoveryIntervalMs: number,
  watchRenewalMs: number,
  database = getDb()
): Promise<Date | null> {
  const result = await database.execute<{ wakeup_ms: number | null }>(sql`
    with connections as (
      select owner_id, id, last_discovered_at
      from calendar_connections
      where status <> 'needs_reconnect'
    ),
    schedule as (
      select min(coalesce(last_discovered_at + ${discoveryIntervalMs}::double precision * interval '1 millisecond',
        'epoch'::timestamptz)) as due_at
      from connections
      union all
      select min(source.next_sync_at)
      from calendar_connection_calendars source
      join connections on connections.owner_id = source.owner_id
        and connections.id = source.connection_id
      where source.selected and source.status <> 'needs_reconnect'
      union all
      select min(greatest(channel.expires_at - ${watchRenewalMs}::double precision * interval '1 millisecond',
        channel.renewal_retry_at))
      from calendar_watch_channels channel
      join connections on connections.owner_id = channel.owner_id
        and connections.id = channel.connection_id
      where channel.state in ('active', 'renewing')
    )
    select (extract(epoch from min(due_at)) * 1000)::double precision as wakeup_ms
    from schedule
  `);
  const wakeup = result.rows[0]?.wakeup_ms;
  return wakeup == null ? null : new Date(Math.floor(wakeup));
}
