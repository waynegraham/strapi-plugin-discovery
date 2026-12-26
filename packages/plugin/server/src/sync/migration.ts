import type { Core } from '@strapi/strapi';

// Private PostgreSQL schema, separate from Strapi's schema diff and pg-boss.
// Serialize installation when the web process and worker start together.
export async function migrate(db: Core.Strapi['db'], stream: string, prefix: string, initial: string, hash: string) {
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
      create table if not exists discovery_sync.edges (
        generation text not null, uid text not null, document_id text not null,
        authority_uid text not null, authority_id text not null,
        primary key (generation, uid, document_id, authority_uid, authority_id),
        foreign key (generation, uid, document_id)
          references discovery_sync.state (generation, uid, document_id)
      );
      create index if not exists discovery_reverse on discovery_sync.edges
        (generation, authority_uid, authority_id, document_id);
      create table if not exists discovery_sync.scans (
        generation text primary key, completed_at timestamptz not null, drift integer not null,
        queued integer not null, quarantined integer not null
      );
      create index if not exists discovery_replay on discovery_sync.events (generation, id);
      create table if not exists discovery_sync.releases (
        stream text primary key, prefix text unique not null, mapping_hash text not null,
        epoch integer not null default 1, active text not null, previous text
      );
      create table if not exists discovery_sync.generations (
        stream text references discovery_sync.releases, tag text not null, build_id uuid,
        base_epoch integer not null, watermark bigint not null, prepared boolean not null default false,
        keep_until timestamptz, primary key (stream, tag)
      );
      create table if not exists discovery_sync.backfill (
        stream text not null, tag text not null, uid text not null, document_id text not null,
        primary key (stream, tag, uid, document_id),
        foreign key (stream, tag) references discovery_sync.generations
      );
      create table if not exists discovery_sync.activations (
        stream text not null, epoch integer not null, previous text not null, active text not null,
        operation text not null, actor text not null, reason text not null,
        activated_at timestamptz not null default clock_timestamp(), primary key (stream, epoch),
        foreign key (stream, active) references discovery_sync.generations
      );
    `);
    // The original queue key survives every switch, including server restarts.
    await trx.raw(`insert into discovery_sync.releases (stream, prefix, active, mapping_hash)
      values (?, ?, ?, ?) on conflict (stream) do nothing`, [stream, prefix, initial, hash]);
    await trx.raw(`insert into discovery_sync.generations (stream, tag, base_epoch, watermark, prepared)
      values (?, ?, 0, 0, true) on conflict (stream, tag) do nothing`, [stream, initial]);
  });
}
