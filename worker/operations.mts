export type Sync = ReturnType<typeof import('../packages/plugin/server/src/sync/publication').publicationSync>;

// Local server operators only. Never accept projection data or index requests.
export async function operate(sync: Sync, args: string[]) {
  const [command, generation, uid, documentId, version] = args;
  if (command === 'release' && args.length === 1) return sync.release();
  if (command === 'vector-status' && args.length === 2) return sync.vectors.status(generation);
  if (command === 'vector-quarantine' && args.length === 2) return sync.vectors.quarantine(generation);
  if (command === 'vector-retry' && args.length === 4 && /^[1-9][0-9]{0,9}$/.test(args[3]))
    return sync.vectors.retry({ tag: generation, document_id: args[2], version: Number(args[3]) });
  if (['rebuild', 'resume', 'vector-rebuild'].includes(command) && args.length === 2) {
    if (command === 'vector-rebuild') await sync.beginVectors(generation);
    if (command === 'rebuild') await sync.begin(generation);
    let progress;
    do { progress = await sync.step(generation); } while (!progress.ready);
    if (progress.vectors) return sync.vectors.status(generation);
    return { generation, epoch: progress.epoch, ready: true };
  }
  if ((command === 'activate' || command === 'rollback' || command === 'recover') &&
      args.length === 5 && /^[1-9][0-9]{0,9}$/.test(args[2])) {
    const [, , epoch, actor, reason] = args;
    return sync.switchRelease({ operation: command, generation, epoch: Number(epoch), actor, reason });
  }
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
