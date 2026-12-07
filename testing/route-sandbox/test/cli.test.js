import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));

test('kitbag capitalize prints its arguments capitalized', () => {
  const result = spawnSync(process.execPath, [cli, 'capitalize', 'hello', 'world'], { encoding: 'utf8' });
  assert.equal(result.status, 0);
  assert.equal(result.stdout, 'Hello world\n');
});
