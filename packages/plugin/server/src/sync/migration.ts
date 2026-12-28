import type { Core } from '@strapi/strapi';
import { baseline } from './revisions';
import { hash as digest } from './state';
import { monitoringSchema } from './monitoring';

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
      create table if not exists discovery_sync.revisions (
        stream text references discovery_sync.releases, id uuid not null default gen_random_uuid(),
        parent uuid, base_epoch integer not null, author text not null,
        config jsonb not null, digest text not null, created_at timestamptz not null default now(),
        submitted_at timestamptz, primary key (stream, id),
        foreign key (stream, parent) references discovery_sync.revisions
      );
      create unique index if not exists discovery_baseline on discovery_sync.revisions (stream) where parent is null;
      alter table discovery_sync.releases add column if not exists revision_id uuid,
        add column if not exists previous_revision_id uuid;
      alter table discovery_sync.generations add column if not exists revision_id uuid,
        add column if not exists codec text not null default 'default';
      alter table discovery_sync.generations add column if not exists model_fingerprint text;
      create table if not exists discovery_sync.vector_cache (
        stream text references discovery_sync.releases, fingerprint text not null, digest text not null,
        result jsonb not null, created_at timestamptz not null default now(),
        primary key (stream, fingerprint, digest)
      );
      create table if not exists discovery_sync.vector_jobs (
        stream text not null, tag text not null, document_id text not null,
        version integer not null, content_hash text not null,
        ar text, en text, missing integer not null check (missing between 0 and 2),
        lease uuid, attempts integer not null default 0, due timestamptz not null default now(),
        primary key (stream, tag, document_id),
        foreign key (stream, tag) references discovery_sync.generations,
        check (ar is not null or en is not null)
      );
      alter table discovery_sync.vector_jobs add column if not exists queued_at timestamptz not null default now();
      alter table discovery_sync.scans add column if not exists epoch integer,
        add column if not exists persistent boolean not null default false;
      create table if not exists discovery_sync.recovery (
        id bigint generated always as identity primary key,
        stream text not null, epoch integer not null, tag text not null, action text not null, actor text not null,
        uid text, document_id text, version integer, queued_version integer,
        created_at timestamptz not null default clock_timestamp(),
        foreign key (stream, tag) references discovery_sync.generations
      );
      create index if not exists discovery_recovery_recent on discovery_sync.recovery (stream, id desc);
      create index if not exists discovery_vector_pending on discovery_sync.vector_jobs (stream, due)
        where missing > 0 and attempts < 5;
      create index if not exists discovery_vector_leases on discovery_sync.vector_jobs (stream, due)
        where lease is not null;
      alter table discovery_sync.activations add column if not exists revision_id uuid,
        add column if not exists previous_revision_id uuid;
    `);
    await trx.raw(monitoringSchema);
    // The original queue key survives every switch, including server restarts.
    await trx.raw(`insert into discovery_sync.releases (stream, prefix, active, mapping_hash)
      values (?, ?, ?, ?) on conflict (stream) do nothing`, [stream, prefix, initial, hash]);
    await trx.raw(`insert into discovery_sync.generations (stream, tag, base_epoch, watermark, prepared)
      values (?, ?, 0, 0, true) on conflict (stream, tag) do nothing`, [stream, initial]);

    // Every pre-D11 activation used the same fixed configuration. Preserve
    // its epoch and rollback target, including builds already in progress.
    const config = baseline(hash);
    await trx.raw(`insert into discovery_sync.revisions
      (stream, base_epoch, author, config, digest, submitted_at)
      select stream, 0, 'bootstrap', ?::jsonb, ?, now() from discovery_sync.releases
      where stream = ? and mapping_hash = ? on conflict do nothing`,
    [JSON.stringify(config), digest(config), stream, hash]);
    await trx.raw(`update discovery_sync.releases r set revision_id = v.id,
      previous_revision_id = case when r.previous is not null then v.id end
      from discovery_sync.revisions v where v.stream = r.stream and v.parent is null
      and r.stream = ? and r.revision_id is null`, [stream]);
    await trx.raw(`update discovery_sync.generations g set revision_id = v.id
      from discovery_sync.revisions v where v.stream = g.stream and v.parent is null
      and g.stream = ? and g.revision_id is null`, [stream]);
    await trx.raw(`update discovery_sync.activations a set revision_id = v.id, previous_revision_id = v.id
      from discovery_sync.revisions v where v.stream = a.stream and v.parent is null
      and a.stream = ? and a.revision_id is null`, [stream]);
  });
}
