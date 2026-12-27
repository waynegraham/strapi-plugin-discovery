import { readFileSync } from 'node:fs';
import plugin from 'strapi-plugin-discovery/strapi-server';

// Read only explicitly supplied, pre-ranked development data. No service connections.
try {
  if (process.argv.length !== 3) throw new Error();
  const report = plugin.services.evaluation().evaluate(JSON.parse(readFileSync(process.argv[2], 'utf8')));
  console.log(JSON.stringify(report, null, 2));
} catch {
  console.error('Expected one ranked development JSON file. See docs/D16.md.');
  process.exitCode = 1;
}
