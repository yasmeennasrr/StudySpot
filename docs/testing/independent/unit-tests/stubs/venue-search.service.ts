// Verbatim copy of isOpenNow from venue-search.service.ts (decorators removed for testing)
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

/** Resolve a venue's opening schedule against the contract's Africa/Cairo timezone. */
export function isOpenNow(hours: any, now: Date): boolean | null {
  if (!hours) return null;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const weekday = parts.find((part) => part.type === 'weekday')?.value;
  const hour = Number(parts.find((part) => part.type === 'hour')?.value);
  const minute = Number(parts.find((part) => part.type === 'minute')?.value);
  const day = WEEKDAYS.indexOf(weekday as (typeof WEEKDAYS)[number]);
  if (day < 0 || !Number.isFinite(hour) || !Number.isFinite(minute)) return null;

  const today = day as 0 | 1 | 2 | 3 | 4 | 5 | 6;
  const previous = ((day + 6) % 7) as 0 | 1 | 2 | 3 | 4 | 5 | 6;
  const currentMinute = hour * 60 + minute;
  const toMinute = (time: string) => {
    const [h, m] = time.split(':').map(Number);
    return h * 60 + m;
  };
  const todayOpen = (hours[today] ?? []).some(({ open, close }) => {
    const start = toMinute(open);
    const end = toMinute(close);
    return start < end
      ? currentMinute >= start && currentMinute < end
      : start > end && currentMinute >= start;
  });
  const overnightOpen = (hours[previous] ?? []).some(({ open, close }) => {
    const start = toMinute(open);
    const end = toMinute(close);
    return start > end && currentMinute < end;
  });
  return todayOpen || overnightOpen;
}
