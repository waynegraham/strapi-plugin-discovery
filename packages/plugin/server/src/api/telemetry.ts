import type { Input } from './contract';

type Mode = Input['profile'] | 'browse';
type Locale = Input['locale'];
export type Outcome = 'error' | 'restart' | { zero: boolean; fallback: boolean };
type Sample = { at: number; ms: number; outcome: Outcome };

// Only the eight validated language/mode combinations can enter this buffer.
// No request, response, exception, identity or release identifiers are retained.
export function telemetry(aggregate: (locale: Locale, mode: Mode, elapsed: number, outcome: Outcome) => void) {
  const groups = new Map<string, { locale: Locale; mode: Mode; samples: Sample[] }>();
  function record(locale: Locale, mode: Mode, elapsed: number, outcome: Outcome) {
    aggregate(locale, mode, elapsed, outcome);
    const id = locale + mode;
    const group = groups.get(id) ?? { locale, mode, samples: [] as Sample[] };
    group.samples.push({ at: Date.now(), ms: Math.ceil(elapsed), outcome });
    if (group.samples.length > 2000) group.samples.shift();
    groups.set(id, group);
  }

  function summary() {
    const since = Date.now() - 900000;
    return [...groups.values()].flatMap(group => {
      group.samples = group.samples.filter(sample => sample.at >= since);
      const { mode, locale, samples } = group;
      const requests = samples.length;
      if (!requests) return [];
      const latency = samples.map(sample => sample.ms).sort((a, b) => a - b);
      let errors = 0, restarts = 0, empty = 0, fallbacks = 0;
      for (const { outcome } of samples) {
        if (outcome === 'error') errors++;
        else if (outcome === 'restart') restarts++;
        else {
          if (outcome.zero) empty++;
          if (outcome.fallback) fallbacks++;
        }
      }
      return [{ locale, mode, requests, p95: latency[Math.ceil(requests * 0.95) - 1], errors, restarts, empty, fallbacks }];
    });
  }
  return { record, summary };
}

export type Traffic = ReturnType<ReturnType<typeof telemetry>['summary']>;
