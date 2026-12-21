import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import test from 'node:test';

for (const workflow of ['chinook-official-source-watch', 'noaa-tide-historical-watch']) {
  test(workflow + ' distinguishes an absent baseline from a failed lookup', () => {
    const yaml = readFileSync(new URL('../.github/workflows/' + workflow + '.yml', import.meta.url), 'utf8');
    const block = yaml.match(/^          if git ls-remote [^\n]+\n[\s\S]*?^          fi$/m)?.[0];
    assert.ok(block);
    // Stub the lookup and replace the existing-branch body. No checkout, file writes or remote.
    const probe = block.replace(/then\n[\s\S]*?^          else$/m, 'then\n echo found\nelse');
    assert.doesNotMatch(probe, /git (fetch|show)/);
    for (const status of [0, 2, 128]) {
      const script = 'set -eu\nBRANCH=fixture\ngit() { return ' + status + '; }\n' + probe;
      const result = spawnSync('bash', ['-c', script], {encoding: 'utf8'});
      assert.equal(result.status, status === 128 ? 128 : 0);
      assert.equal(result.stdout.includes('found'), status === 0);
    }
  });
}
