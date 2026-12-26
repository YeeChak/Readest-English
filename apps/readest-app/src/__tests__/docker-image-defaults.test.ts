// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const dockerfile = readFileSync(path.join(repoRoot, 'Dockerfile'), 'utf8');
const productionStage = dockerfile.slice(dockerfile.indexOf('AS production-stage'));

describe('Docker image runtime defaults', () => {
  test('needs no edition flag at runtime', () => {
    expect(productionStage).not.toMatch(/^ENV SELF_HOSTED=/m);
  });
});
