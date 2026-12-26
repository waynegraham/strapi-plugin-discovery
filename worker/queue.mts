import { createHash } from 'node:crypto';
import type { Core } from '@strapi/strapi';
import { PgBoss, type Db } from 'pg-boss';

type Connection = Core.Strapi['db']['connection'];

// pg-boss SQL uses PostgreSQL positional parameters. Borrow the host's pg
// connection directly, including the transaction's pinned connection on send.
function database(connection: Connection): Db {
  return {
    async executeSql(text, values) {
      const client = await connection.client.acquireConnection();
      try {
        return await client.query(text, values);
      } finally {
        await connection.client.releaseConnection(client);
      }
    },
  };
}

export async function openQueue(app: Core.Strapi) {
  const sync = app.plugin('discovery').service('publicationSync');
  const generation: string = sync.target();
  const queue = 'work-' + createHash('sha256').update(generation).digest('hex').slice(0, 24);
  const connection = app.db.connection;
  const boss = new PgBoss({ db: database(connection), schema: 'discovery_jobs', schedule: false });
  boss.on('error', () => app.log.error('Discovery queue maintenance failed'));
  const policy = { retryLimit: 4, retryDelay: 1, retryBackoff: true, expireInSeconds: 120 };
  try {
    await boss.start();
    await boss.createQueue(queue, policy);
  } catch {
    await boss.stop();
    throw new Error('Discovery queue startup failed');
  }

  // The state row is a coalescing outbox. Enqueue and advance the cursor
  // together. Keep the event journal intact for subsequent rebuild replay.
  async function dispatch() {
    return connection.transaction(async trx => {
      const table = 'discovery_sync.state';
      const row = await trx(table).where({ generation }).whereRaw('queued < desired')
        .orderBy('updated_at').forUpdate().skipLocked().first();
      if (!row) return false;
      const data = sync.parse({ generation, uid: row.uid, documentId: row.document_id, version: row.desired });
      const id = await boss.send(queue, data, { ...policy, db: database(trx) });
      if (!id) throw new Error('Discovery enqueue failed');
      await trx(table).where({ generation, uid: row.uid, document_id: row.document_id })
        .update({ queued: row.desired });
      return true;
    });
  }

  async function consume() {
    const [job] = await boss.fetch<unknown>(queue, { includeMetadata: true });
    if (!job) return 'idle';
    let data;
    let result;
    try {
      // Strapi configures pg to return JSONB as text.
      data = sync.parse(typeof job.data === 'string' ? JSON.parse(job.data) : job.data);
      result = await sync.apply(data);
    } catch {
      const final = job.retryCount >= job.retryLimit;
      try {
        if (data) await sync.failed(data, final);
      } finally {
        await boss.fail(queue, job.id, { reason: 'publication_failed' });
      }
      return final ? 'quarantined' : 'retrying';
    }
    await boss.complete(queue, job.id);
    return result;
  }

  return { dispatch, consume, close: () => boss.stop() };
}
