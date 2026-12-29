import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

// Vitest walks the entire import graph even if no source files changed.
// Use the graph for app code, and run isolated test edits directly.
const args = process.argv.slice(2);
const base = args[0] && !args[0].startsWith('-') ? args.shift() : 'HEAD';
const app = 'apps/readest-app';
const sources = `${app}/src/`;
const inputs = [sources, `${app}/vitest.*`, `${app}/tsconfig*.json`, `${app}/package.json`, 'package.json', 'pnpm-lock.yaml'];
const paths = (...options) => execFileSync('git', [...options, '-z', '--', ...inputs], { encoding: 'utf8' }).split('\0').filter(Boolean);
const files = new Set([
  ...paths('diff', '--name-only', '--no-renames', base),
  ...paths('ls-files', '--others', '--exclude-standard'),
]);

if (!files.size) {
  console.log('No app source or unit test changes.');
} else {
  const changed = [...files];
  const full = changed.some(file => !file.startsWith(sources) || !existsSync(file));
  const testsOnly = changed.length <= 64 && changed.every(file => /\.test\.tsx?$/.test(file));
  const selection = full ? ['src/__tests__/'] : testsOnly
    ? changed.map(file => file.slice(app.length + 1))
    : ['--changed', base];
  // Run the app's test script directly. npm_execpath can be a standalone pnpm.exe.
  const result = spawnSync(process.execPath, [
    '--run', 'test', '--', 'run', '--passWithNoTests', ...selection, ...args,
  ], { cwd: app, stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
