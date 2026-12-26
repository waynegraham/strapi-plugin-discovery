import { existsSync, unwatchFile, watchFile, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export const viewerPort = 1339;

// Only this checkout's viewer observes the stop request. No public shutdown
// route and no signals sent to arbitrary processes that might own the port.
export function onViewerStop(root, destroy) {
  const file = join(root, 'stop.request');
  writeFileSync(file, '');
  watchFile(file, { persistent: false, interval: 200 }, async current => {
    if (!current.size) return;
    unwatchFile(file);
    await destroy();
  });
}

function listening(port) {
  return new Promise((resolve, reject) => {
    const socket = createConnection(port, '127.0.0.1');
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', e => e.code === 'ECONNREFUSED' ? resolve(false) : reject(e));
  });
}

export async function stopViewer(root, port = viewerPort) {
  if (!existsSync(root) || !await listening(port)) return;
  writeFileSync(join(root, 'stop.request'), 'stop');
  for (let i = 0; i < 40; i++) {
    await delay(250);
    if (!await listening(port)) return;
  }
  throw new Error('Port ' + port + ' is still in use. Stop the viewer with Ctrl+C before stopping Docker.');
}
