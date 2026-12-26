import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod';

export function localKeys(stateFile, initialize = true) {
  const secret = () => randomBytes(32).toString('hex');
  const key = z.string().regex(/^[a-f0-9]{64}$/);
  const schema = z.strictObject({
    DISCOVERY_TEST_PASSWORD: key, ADMIN_JWT_SECRET: key, API_TOKEN_SALT: key,
    TRANSFER_TOKEN_SALT: key, ENCRYPTION_KEY: key, APP_KEYS: z.string().regex(/^[a-f0-9]{64},[a-f0-9]{64}$/),
  });
  if (!existsSync(stateFile)) {
    if (!initialize) throw new Error('Run npm run import:snapshot first');
    mkdirSync('.local', { recursive: true, mode: 0o700 });
    const keys = Object.fromEntries(Object.keys(schema.shape).map(k => [k, secret()]));
    keys.APP_KEYS += ',' + secret();
    writeFileSync(stateFile, JSON.stringify(keys), { mode: 0o600, flag: 'wx' });
  }
  const settings = schema.safeParse(JSON.parse(readFileSync(stateFile, 'utf8')));
  if (!settings.success) throw new Error('Invalid local library settings');
  return settings.data;
}
