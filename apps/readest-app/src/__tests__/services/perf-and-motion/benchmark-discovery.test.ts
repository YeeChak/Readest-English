// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { expect, test } from 'vitest';

test('the Node CLI discovers the three edition benchmarks on the host platform', () => {
  const result = spawnSync(
    process.execPath,
    ['--experimental-strip-types', 'bench/index.ts', '--list', '--force'],
    {
      encoding: 'utf8',
      windowsHide: true,
    },
  );
  expect(result.status, result.stderr).toBe(0);
  for (const name of ['english-learning', 'ai-pipeline', 'local-first-sync'])
    expect(result.stdout).toContain(name);
});
