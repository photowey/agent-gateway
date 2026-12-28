import type { LogEntry } from '../logger';

export type StatsRange = '1h' | '24h';

const MINUTE = 60_000;
// Match the final relay record so retries and diagnostics do not inflate the totals.
const completion = /^\[Completed\] (.+) ([1-5]\d{2}) first_byte=(\d+)ms total=(\d+)ms(?: \| .*)?$/;
// Rotated logs can contain records written by older releases.
const legacyCompletion = /^\[完成\] (.+) ([1-5]\d{2}) 首包=(\d+)ms 总计=(\d+)ms(?: \| .*)?$/;

export function summarizeRequests(entries: LogEntry[], range: StatsRange, now = Date.now()) {
  const bucketMinutes = range === '1h' ? 5 : 60;
  const bucketCount = range === '1h' ? 12 : 24;
  const bucketMs = bucketMinutes * MINUTE;
  // Log timestamps have second precision. Include the current second in the last bucket.
  const end = Math.floor(now / 1000) * 1000 + 1000;
  const start = end - bucketCount * bucketMs;
  const buckets = Array.from({ length: bucketCount }, (_, index) => ({
    start: start + index * bucketMs,
    total: 0,
    httpErrors: 0,
  }));
  const upstreams = new Map<string, number>();
  let total = 0;
  let successful = 0;
  let httpErrors = 0;
  let firstByteMs = 0;
  let durationMs = 0;

  for (const entry of entries) {
    const match = completion.exec(entry.msg) ?? legacyCompletion.exec(entry.msg);
    if (!match) continue;
    const timestamp = Date.parse(entry.time.replace(' ', 'T'));
    if (!(timestamp >= start && timestamp < end)) continue;
    const [, name, statusText, firstByteText, durationText] = match;
    const status = Number(statusText);
    const bucket = buckets[Math.floor((timestamp - start) / bucketMs)];
    total++;
    bucket.total++;
    if (status >= 200 && status < 300) successful++;
    if (status >= 400) {
      httpErrors++;
      bucket.httpErrors++;
    }
    firstByteMs += Number(firstByteText);
    durationMs += Number(durationText);
    upstreams.set(name, (upstreams.get(name) ?? 0) + 1);
  }

  const topUpstreams = Array.from(upstreams, ([name, total]) => ({ name, total }))
    .sort((left, right) => right.total - left.total || left.name.localeCompare(right.name))
    .slice(0, 5);
  return {
    total, successful, httpErrors, bucketMinutes, buckets, topUpstreams,
    averageFirstByteMs: total ? Math.round(firstByteMs / total) : null,
    averageDurationMs: total ? Math.round(durationMs / total) : null,
  };
}

export type RequestStats = ReturnType<typeof summarizeRequests>;
