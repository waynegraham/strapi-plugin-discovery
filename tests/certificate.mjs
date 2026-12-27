import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function certificate(ip = '127.0.0.1') {
  const dir = mkdtempSync(join(tmpdir(), 'discovery-tls-'));
  try {
    execFileSync('openssl', ['req', '-new', '-x509', '-newkey', 'rsa:2048', '-nodes',
      '-keyout', 'key.pem', '-out', 'cert.pem', '-days', '1', '-subj', '/CN=Discovery test',
      '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'subjectAltName=IP:' + ip + ',DNS:e5.internal.test'],
    { cwd: dir, stdio: 'pipe' });
    return { key: readFileSync(join(dir, 'key.pem')), cert: readFileSync(join(dir, 'cert.pem'), 'utf8') };
  } finally {
    rmSync(dir, { recursive: true });
  }
}
