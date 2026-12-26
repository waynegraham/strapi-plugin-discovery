export type Sync = ReturnType<typeof import('../packages/plugin/server/src/sync/publication').publicationSync>;

// Local server operators only. Never accept projection data or index requests.
export async function operate(sync: Pick<Sync, 'retry' | 'reconcile' | 'quarantine'>, args: string[]) {
  const [command, generation, uid, documentId, version] = args;
  if (command === 'reconcile' && args.length === 1) {
    const report = await sync.reconcile();
    if (!report) throw new Error('Scan already running');
    return report;
  }
  if (command === 'quarantine' && args.length === 1) return sync.quarantine();
  if (command === 'retry' && args.length === 5 && /^[1-9][0-9]{0,9}$/.test(version)) {
    const desired = await sync.retry({ generation, uid, documentId, version: Number(version) });
    return { queuedVersion: desired };
  }
  throw new Error('Invalid Discovery operator command');
}
