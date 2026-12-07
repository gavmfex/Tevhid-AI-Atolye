// Verify that the source checkout starts with the same empty data as a fresh install.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

const read = relative => readFile(new URL(relative, new URL('../', import.meta.url)), 'utf8');
assert.deepEqual(JSON.parse(await read('workspace/workspace.json')), { entities: [] });
assert.deepEqual(JSON.parse(await read('.mcp.json')), { mcpServers: {} });
assert.doesNotMatch(await read('.env.example'), /^\s*\w+=\s*[^\s#]+/m);
assert.match(await read('desktop/service/server.mjs'), /defaultBypass: false/);
const allowedWorkspace = /^workspace\/(?:workspace\.json|_shared\/(?:report\.(?:css|js)|examples\.css))$/;
const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
for (const file of tracked) {
  assert.doesNotMatch(file, /^(?:\.agents|\.claude|\.codex|context|projects|processes|inbox|beyin|ses-kutuphanesi|egitim)\//);
  if (file.startsWith('workspace/')) assert.match(file, allowedWorkspace);
}
console.log('Empty workspace and no bundled accounts or local agent data.');
