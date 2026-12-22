const DAY_MS = 86_400_000;

/** `yyyy-MM-ddTHH:mm:ss` of `time` on a clock in the IANA `timeZone`, by default that of this process. */
export function wallClock(time: number, timeZone?: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(time);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? '';
  const year = part('year').padStart(4, '0');
  return `${year}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}:${part('second')}`;
}

/**
 * The time at which a clock in `timeZone` shows `wall`, given as if it were UTC. As in `Date`,
 * a clock time that occurs twice is the earlier one, and one skipped by a clock change counts
 * on from before the change.
 */
export function timeOfWallClock(wall: number, timeZone?: string): number {
  const offsetAt = (time: number) =>
    Date.parse(`${wallClock(time, timeZone)}Z`) - Math.floor(time / 1000) * 1000;
  // No zone is a whole day off UTC, so this is the offset before any clock change near `wall`.
  const early = wall - offsetAt(wall - DAY_MS);
  const late = wall - offsetAt(early);
  return late + offsetAt(late) === wall ? late : early;
}
