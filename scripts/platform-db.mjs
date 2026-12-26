import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

export function archiveAt(folder) {
  const dir = realpathSync(folder);
  const withinData = relative(resolve('data'), dir);
  if (!/^[\w-]+$/.test(withinData)) throw new Error('Expected a dump directory immediately under data/');
  const files = readdirSync(dir, { withFileTypes: true }).filter(f => f.isFile() && f.name.endsWith('.dump'));
  if (files.length !== 1) throw new Error('Expected exactly one custom-format dump');
  const path = join(dir, files[0].name);
  const expected = readFileSync(path + '.sha256', 'utf8').trim().split(/\s+/)[0];
  const data = readFileSync(path);
  const hash = createHash('sha256').update(data).digest('hex');
  if (expected.toLowerCase() !== hash || data.subarray(0, 5).toString() !== 'PGDMP')
    throw new Error('Database archive checksum or format mismatch');
  return { data, hash };
}

// Restore content and link tables. Leave live identities, tokens, settings,
// history, webhooks, application functions and triggers outside this copy.
export function restoreList(toc) {
  if (!toc.includes('Dumped from database version: 17.')) throw new Error('Expected PostgreSQL 17');
  const rows = toc.split('\n').filter(line => {
    const match = /^\d+; \d+ \d+ (TABLE DATA|TABLE|SEQUENCE OWNED BY|SEQUENCE SET|SEQUENCE|DEFAULT|CONSTRAINT|FK CONSTRAINT|INDEX) public (\w+) /.exec(line);
    if (!match) return false;
    const [, kind, table] = match;
    return kind !== 'TABLE DATA' || !/^(admin_|up_|strapi_)/.test(table);
  });
  if (!rows.some(line => line.includes(' TABLE DATA public works '))) throw new Error('Missing Work data');
  return rows.join('\n') + '\n';
}

export function platformStack(project) {
  if (process.env.CI || !/^discovery-platform-[a-f0-9]{16}$/.test(project))
    throw new Error('Private platform restores are local only');
  const cwd = process.cwd();
  const env = { ...process.env, DISCOVERY_RESTORE_PASSWORD: randomBytes(32).toString('hex') };
  function docker(args, input) {
    const { status, stdout, stderr } = spawnSync('docker', args, {
      input, env, cwd, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8', windowsHide: true,
    });
    if (status !== 0) {
      // Errors from COPY and OpenSearch may include excerpts of private records.
      const reason = stderr?.match(/(?:ERROR|FATAL): +([^\r\n]+)/)?.[1];
      const safe = reason?.match(/^(?:relation|function|extension|column|constraint|operator class|role) "[\w. ]+" (?:does not exist|already exists)/);
      throw new Error('Local Docker ' + args[0] + ' failed' + (safe ? ': ' + safe[0] : ''));
    }
    return stdout;
  }
  const host = env.DOCKER_HOST || docker(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']).trim();
  if (!/^(unix|npipe):\/\//.test(host) || (env.DOCKER_HOST && env.DOCKER_CONTEXT))
    throw new Error('Use a local Docker socket');
  const compose = (...args) => docker(['compose', '-p', project, '-f', 'compose.platform.yaml', ...args]);
  const exec = (args, input) => docker(['compose', '-p', project, '-f', 'compose.platform.yaml',
    'exec', '-T', '-u', 'postgres', 'postgres', ...args], input);
  const sql = (query, db = 'catalog', user = 'catalog_owner') =>
    exec(['psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-U', user, '-d', db], query).trim();
  return { compose, exec, sql };
}

export function restore(stack, archive) {
  const { compose, exec, sql } = stack;
  compose('up', '-d', '--wait', 'postgres');
  const toc = exec(['sh', '-ec', 'umask 077; cat > /tmp/source.dump; pg_restore -l /tmp/source.dump'], archive);
  try {
    const list = restoreList(toc);
    exec(['sh', '-ec', 'umask 077; cat > /tmp/restore.list'], list);
    sql('CREATE ROLE catalog_owner LOGIN NOSUPERUSER; CREATE DATABASE catalog OWNER catalog_owner;', 'postgres', 'postgres');
    sql('CREATE EXTENSION pg_trgm; CREATE EXTENSION unaccent;', 'catalog', 'postgres');
    const load = (...sections) => exec(['pg_restore', '-U', 'catalog_owner', '-d', 'catalog',
      '--single-transaction', '--no-owner', '--no-privileges', '--no-tablespaces', '--no-comments',
      '-L', '/tmp/restore.list', ...sections.map(s => '--section=' + s), '/tmp/source.dump']);
    console.log('Restoring the catalog and relationship tables');
    load('pre-data', 'data');
    // Clear references to excluded accounts before restoring foreign keys.
    sql(`DO $$ DECLARE col record; BEGIN
      FOR col IN SELECT table_name, column_name FROM information_schema.columns
        WHERE table_schema='public' AND column_name IN ('created_by_id','updated_by_id')
      LOOP EXECUTE format('UPDATE public.%I SET %I=NULL WHERE %I IS NOT NULL',
          col.table_name,col.column_name,col.column_name);
      END LOOP;
    END $$;`);
    console.log('Restoring constraints and indexes');
    load('post-data');
    sql('ANALYZE;');
    sql('ALTER DATABASE catalog SET default_transaction_read_only = on;', 'postgres', 'postgres');
  } finally {
    exec(['unlink', '/tmp/source.dump']);
  }
}

export function inspectCatalog({ sql }) {
  const report = JSON.parse(sql(`BEGIN READ ONLY;
    SELECT json_build_object(
      'tables', (SELECT count(*) FROM pg_tables WHERE schemaname='public'),
      'foreignKeys', (SELECT count(*) FROM pg_constraint WHERE contype='f'),
      'unvalidated', (SELECT count(*) FROM pg_constraint WHERE NOT convalidated),
      'invalidIndexes', (SELECT count(*) FROM pg_index WHERE NOT indisvalid),
      'readOnly', current_setting('default_transaction_read_only') = 'on',
      'operationalRows', (SELECT sum(n) FROM (
        SELECT count(*) n FROM admin_users UNION ALL SELECT count(*) FROM strapi_sessions
        UNION ALL SELECT count(*) FROM strapi_api_tokens UNION ALL SELECT count(*) FROM up_users
        UNION ALL SELECT count(*) FROM strapi_webhooks UNION ALL SELECT count(*) FROM strapi_transfer_tokens
      ) counts),
      'publishedWorks', count(*) FILTER (WHERE published_at IS NOT NULL),
      'distinctWorks', count(DISTINCT document_id),
      'publishedIds', count(DISTINCT document_id) FILTER (WHERE published_at IS NOT NULL),
      'unpublishedRows',count(*) FILTER (WHERE published_at IS NULL),
      'termGroups',to_regclass('public.search_term_groups') IS NOT NULL
    ) FROM works;
    COMMIT;`));
  if (!report.publishedWorks || report.publishedIds !== report.publishedWorks ||
      report.operationalRows || report.unvalidated || !report.foreignKeys ||
      report.invalidIndexes || !report.readOnly)
    throw new Error('Catalog verification failed');
  return report;
}
