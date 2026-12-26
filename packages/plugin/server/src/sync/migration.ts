import type { Core } from '@strapi/strapi';

// Private PostgreSQL schema, separate from Strapi's schema diff and pg-boss.
// Serialize installation when the web process and worker start together.
export async function migrate(db: Core.Strapi['db']) {
  if (db.connection.client.dialect !== 'postgresql') throw new Error('Discovery sync requires PostgreSQL');
  await db.connection.transaction(async trx => {
    await trx.raw("select pg_advisory_xact_lock(hashtext('discovery_sync.v1'))");
    await trx.raw(`
      create schema if not exists discovery_sync;
      create table if not exists discovery_sync.state (
        generation text not null, uid text not null, document_id text not null,
        desired integer not null default 1, queued integer not null default 0,
        applied integer not null default 0, content_hash text, last_error text,
        dirty boolean generated always as (desired > applied) stored,
        updated_at timestamptz not null default now(),
        primary key (generation, uid, document_id),
        check (desired >= queued and queued >= applied and applied >= 0)
      );
      create index if not exists discovery_pending on discovery_sync.state (generation, updated_at)
        where queued < desired;
      create table if not exists discovery_sync.events (
        id bigint generated always as identity primary key,
        generation text not null, uid text not null, document_id text not null,
        version integer not null, action text not null, dependencies jsonb not null,
        created_at timestamptz not null default now(),
        unique (generation, uid, document_id, version)
      );
    `);
  });
}
