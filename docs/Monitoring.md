# D23 · Monitoring public search

Open **Discovery → Health** and choose **Refresh**. The screen combines public traffic from every upgraded server using the same sync stream and PostgreSQL database. Coverage and drift still refer to the active release. Traffic spans release switches so an operator can see what visitors experienced during a rollout.

Use **View Discovery** to read aggregate health. Only **Operate search indexing** grants access to failed job keys, recovery history and retry actions. Follow the [D23 recovery procedure](D23.md#recover-a-failed-job) for individual jobs. Private viewers with sync disabled have no monitoring store, worker or public search route enabled by this feature.

Open **Help** beside [Search health](images/health-help-en.png) to interpret signals and recovery actions or beside [Public search](images/traffic-help-en.png) to interpret latency, outcomes and trends. Both guides are available to viewers when the report is enabled. Press **Enter** or **Space** to open a guide and **Escape** to return to the same control.

## Reading the signals

**Last signal** is the age in seconds of the latest completed poll for each queue, including idle polls. A worker reports at most once every 15 seconds for each loop it runs. Operator commands do not send signals. Multiple workers share one timestamp per queue. A recent signal means at least one loop can poll. Check queue age, failed jobs and actual coverage to confirm progress. The embedding loop runs only with an enabled model service.

The green **Active** badge identifies the release in use. **Last signal** shows green for a recent required signal, amber for a lag warning and red for a missing or late required signal. A worker warning takes priority over lag. Gray means shared monitoring is unavailable or the embedding loop is optional. The warning list pairs each dot with a description and a suggested action.

| Warning code | Trigger and response |
|---|---|
| `PublicationWorker`, `VectorWorker` | No signal or at least 90 seconds since the last signal. Check worker startup, shared database access and polling. Check embedding service configuration for the vector queue. Vector signals are expected for active embeddings or outstanding vector work. |
| `PublicationLag`, `VectorLag` | Pending work with unknown age, indexing age ≥60 seconds or embedding age ≥300 seconds. Review capacity, model latency and retries. Refresh after the queue drains. |
| `Quarantine` | A job exhausted automatic retries. Correct the cause before an operator retries the current job. |
| `Read` | Active index coverage is unavailable or incomplete. Check the reader’s access to the active generation. A successful connection probe alone does not establish this. |
| `Drift`, `PersistentDrift` | The last completed scan found drift, or consecutive scans found drift on this release. Review quarantines and rescan after repairs finish. |
| `Errors`, `Fallback` | At least one public search failed or used keyword fallback in the displayed window. Identify the affected language and mode. Verify the reader and model service privately before expanding traffic. |
| `Unavailable`, `Incomplete` | Shared data could not be read, or this server could not confirm a batch write in the last 15 minutes. Check database access and sanitized service logs across replicas. The exact local traffic table remains available when the shared read fails. |

Warnings are evaluated at refresh time. They do not send notifications or change the active search profile. Keep separate platform alerts for service downtime, worker deployment and database failures.

**Public search** groups valid public attempts by requested language and mode. Empty input is browse. Invalid requests, rate limits, configuration reads and admin previews are excluded. Errors, restarts, zero results and fallbacks use all attempts as the denominator. A fallback can also return zero results. The 15-minute view includes the current minute. The shared P95 is the upper bound of the bucket containing the nearest-rank 95th percentile after merging histograms. Above 60,000 ms it displays an overflow marker.

**Zero-result trends** compares the latest 24 hours with the preceding 24 hours, at minute resolution. Each cell includes the rate and the counts of zero-result responses and attempts. Change is the current rate minus the previous rate in percentage points. A dash means there were no attempts for that period or no comparison is possible. A new installation starts with partial history. Check sample sizes, failures and restarts before drawing conclusions about relevance.

Choose **Export traffic and trends** to download `discovery-traffic.json` from the displayed shared report. It contains only the aggregate `traffic` and `trends` arrays. The download is available to viewers and excludes job details, operator history and worker signals. Record the observation time separately. The export is unavailable when shared reporting is offline.

## Privacy and API

The existing authenticated, non-cacheable `GET /discovery/health` accepts no parameters. A disabled host still returns only `{"enabled":false}`. The existing `traffic` array keeps its process-local exact P95 and cap of 2,000 observations per group over 15 minutes. The following fields extend the enabled response.

```json
{
  "warnings": ["Fallback"],
  "monitoring": {
    "workers": { "publication": 5, "vector": 12 },
    "incomplete": false,
    "traffic": [
      { "locale": "ar", "mode": "hybrid", "requests": 40, "errors": 0, "empty": 2, "restarts": 0, "fallbacks": 1, "p95": 750 }
    ],
    "trends": [
      { "locale": "ar", "mode": "hybrid", "requests": 240, "empty": 12, "priorRequests": 180, "priorEmpty": 18 }
    ]
  }
}
```

A null `monitoring` means the shared report is unavailable. A null worker age means no signal has been recorded. A null shared `p95` means the percentile exceeded the largest bucket. Counts are aggregates. The stream is a server-selected database partition key and is omitted from the report.

The [collector](../packages/plugin/server/src/sync/monitoring.ts) accepts language, mode, elapsed time and outcome flags. PostgreSQL stores minute counters and fixed latency histograms. It receives no query text or hashes, filters, IP addresses, visitor, request, document, job or worker identifiers, raw exceptions, endpoints, tokens, snippets, snapshots or vectors. Do not log search bodies in upstream proxies or tracing systems. Keep the separate recovery audit and its access controls intact.

## Performance, retention and failures

Search updates at most eight in-memory groups of counters. No database or network operation is awaited for telemetry on the search path. Each busy host flushes one batch every 10 seconds, on Health reads with pending activity and on graceful shutdown. PostgreSQL assigns the minute at write time and atomically adds counters in a consistent lock order. New requests accumulate separately during a write. A worker heartbeat uses the later timestamp so a delayed writer cannot move it backwards.

A crash can lose the unflushed batch. A failed write is dropped because the database might already have committed it. The affected process emits a generic warning and flags recent totals for 15 minutes. Other replicas cannot detect that local loss. Delayed writes can move counts into a later minute. Use these figures for operational monitoring and verify release gates with controlled measurements.

Reports read at most 120 recent minute rows and aggregate at most 23,040 rows per stream over 48 hours. The current minute counts toward both windows. Each sync-enabled process prunes expired rows for its own stream on its first timer tick and hourly thereafter, including idle periods. Reads exclude expired rows immediately. Allow up to one extra hour for physical cleanup while a healthy process is running. During downtime, cleanup resumes on restart. The two heartbeat rows per stream hold only the latest timestamp for each queue. Apply the deployment’s private backup retention policy separately.

## Upgrade, verification and rollback

1. Back up PostgreSQL and confirm the sync host can migrate and read, insert, update and prune its private tables. Upgrade the plugin, admin bundle and worker together. The existing serialized [sync migration](../packages/plugin/server/src/sync/migration.ts) creates `discovery_sync.search_metrics` and `discovery_sync.worker_heartbeats` with stream-scoped primary keys. No reindex, model, mapping, ranking or release change is required.
2. Verify an idle worker signal, make synthetic public searches and refresh Health on a second replica. Check that the shared totals persist after a graceful restart. During a rolling upgrade older hosts contribute only to their own local reports. Allow 48 hours for two full comparison windows.
3. For rollback restore the previous plugin, admin bundle and worker together. The additive tables may remain in place. Older code ignores them and stops automatic cleanup. Arrange expiry of retained counters under the database retention policy for any stream left offline. Re-enabling monitoring resumes pruning.

After rebuilding the plugin, run `node --test tests/health.test.mjs`, `npm run test:integration` and `npm run test:e2e` in the disposable harness. The [integration tests](../tests/health.mjs) exercise concurrent writers, restarts, stream isolation, retention, delayed heartbeats, unavailable reads and operator-only recovery. The [browser checks](../tests/health-browser.mjs) cover viewer isolation, table headers, keyboard controls, RTL and English and Arabic screenshots in `test-results/monitoring-en.png` and `test-results/monitoring-ar.png`.
