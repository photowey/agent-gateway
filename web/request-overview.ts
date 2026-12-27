import { getLocale, onLocaleChange, t } from './i18n';
import { $, api, esc, RequestError } from './ui';
import { summarizeRequests, type RequestStats, type StatsRange } from '../src/api/stats';
import type { LogEntry } from './types';

const LEGACY_LOG_LIMIT = 120;
const LEGACY_POLL_INTERVAL_MS = 12_000;

function formatDuration(ms: number | null, locale: string) {
  if (ms === null) return '';
  const seconds = ms >= 1000;
  return new Intl.NumberFormat(locale, {
    style: 'unit', unit: seconds ? 'second' : 'millisecond', maximumFractionDigits: seconds ? 1 : 0,
  }).format(seconds ? ms / 1000 : ms);
}

function renderTrend(stats: RequestStats | undefined, number: Intl.NumberFormat) {
  const buckets = stats?.buckets ?? [];
  const bucketMs = (stats?.bucketMinutes ?? 0) * 60_000;
  const step = Math.max(1, Math.ceil(Math.max(0, ...buckets.map(bucket => bucket.total)) / 4));
  const ceiling = step * 4;
  const clock = new Intl.DateTimeFormat(getLocale(), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  $('statsTicks').innerHTML = [4, 3, 2, 1, 0].map(level => '<span>' + esc(number.format(level * step)) + '</span>').join('');
  $('statsBuckets').style.setProperty('--bucket-count', String(buckets.length || 1));
  $('statsBuckets').innerHTML = buckets.map(({ start, total, httpErrors }) => {
    const label = t('statsTrendBucket', {
      start: clock.format(start), end: clock.format(start + bucketMs),
      total: number.format(total), errors: number.format(httpErrors),
    });
    return '<li title="' + esc(label) + '"><span class="trend-bucket-label">' + esc(label) +
      '</span><i class="traffic-bar" aria-hidden="true" style="--bar:' + (total / ceiling * 100) + '%;--errors:' +
      (total ? httpErrors / total * 100 : 0) + '%"></i></li>';
  }).join('');
  $('statsTimes').innerHTML = buckets.filter((_, index) => index % (buckets.length / 4) === 0 || index === buckets.length - 1)
    .map(bucket => '<span>' + esc(clock.format(bucket.start)) + '</span>').join('');
  $('statsTrendEmpty').hidden = !stats || stats.total > 0;
  $('statsTrendEmpty').textContent = t('statsNoRequests');
}

function renderUpstreamTraffic(stats: RequestStats | undefined, number: Intl.NumberFormat) {
  $('statsUpstreams').innerHTML = !stats ? '' : stats.topUpstreams.map(({ name, total }) => (
    '<li><div><span class="rank-name">' + esc(name) + '</span><strong>' + esc(number.format(total)) +
    '</strong></div><div class="rank-track" aria-hidden="true"><i style="--share:' + (total / stats.total * 100) + '%"></i></div></li>'
  )).join('');
  $('statsUpstreamsEmpty').hidden = !stats || stats.topUpstreams.length > 0;
}

export function initRequestOverview() {
  const overview = document.getElementById('requestOverview');
  if (!overview) return () => {};

  const choices = document.querySelectorAll<HTMLButtonElement>('#statsRange button');
  let range: StatsRange = '24h';
  let activeRequest: { range: StatsRange } | undefined;
  let stats: RequestStats | undefined;
  let failed = false;
  let usesLegacyLogs = false;
  let legacyBatch: { started: number; entries: Promise<LogEntry[]> } | undefined;

  function render() {
    const locale = getLocale();
    const number = new Intl.NumberFormat(locale);
    $('statsTotal').textContent = stats ? number.format(stats.total) : '';
    const errors = $('statsErrors');
    errors.hidden = !stats;
    errors.classList.toggle('danger-text', !!stats?.httpErrors);
    errors.textContent = stats ? t('statsErrorCount', { count: number.format(stats.httpErrors) }) : '';
    const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 });
    $('statsSuccess').textContent = stats?.total ? percent.format(stats.successful / stats.total) : '';
    $('statsFirstByte').textContent = formatDuration(stats?.averageFirstByteMs ?? null, locale);
    $('statsDuration').textContent = formatDuration(stats?.averageDurationMs ?? null, locale);
    $('statsInterval').textContent = t(range === '1h' ? 'statsFiveMinuteBuckets' : 'statsHourlyBuckets');

    const status = $('statsStatus');
    const message = failed ? t(stats ? 'statsStale' : 'statsUnavailable') : stats ? '' : t('statsLoading');
    if (status.textContent !== message) status.textContent = message;
    status.hidden = !message;
    $('statsScope').textContent = usesLegacyLogs
      ? t('statsLegacyScope', { count: number.format(LEGACY_LOG_LIMIT) })
      : t('statsScope');
    renderTrend(stats, number);
    renderUpstreamTraffic(stats, number);
  }

  async function loadStats(selected: StatsRange) {
    if (!usesLegacyLogs) {
      try {
        return await api<RequestStats>('/api/stats?range=' + selected);
      } catch (error) {
        if (!(error instanceof RequestError) || error.status !== 404) throw error;
        usesLegacyLogs = true;
      }
    }
    const now = Date.now();
    if (!legacyBatch || now - legacyBatch.started >= LEGACY_POLL_INTERVAL_MS) {
      legacyBatch = { started: now, entries: api<LogEntry[]>('/api/logs?n=' + LEGACY_LOG_LIMIT) };
    }
    const batch = legacyBatch;
    try {
      return summarizeRequests(await batch.entries, selected);
    } catch (error) {
      if (legacyBatch === batch) legacyBatch = undefined;
      throw error;
    }
  }

  async function refresh() {
    if (!overview || overview.hidden || activeRequest?.range === range) return;
    const request = { range };
    activeRequest = request;
    try {
      const next = await loadStats(request.range);
      if (activeRequest !== request) return;
      stats = next;
      failed = false;
    } catch {
      if (activeRequest !== request) return;
      failed = true;
    } finally {
      if (activeRequest === request) {
        activeRequest = undefined;
        render();
      }
    }
  }

  for (const button of choices) {
    button.onclick = () => {
      const selected = button.dataset.range;
      if ((selected !== '1h' && selected !== '24h') || selected === range) return;
      range = selected;
      stats = undefined;
      failed = false;
      for (const choice of choices) {
        choice.setAttribute('aria-pressed', String(choice === button));
      }
      render();
      void refresh();
    };
  }
  onLocaleChange(render);
  render();
  return refresh;
}
