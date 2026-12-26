import { spawnSync } from 'node:child_process';
import { cpus } from 'node:os';
import { pathToFileURL } from 'node:url';

const root = new URL('../../../', import.meta.url);
const direct = (url) => process.argv[1] && pathToFileURL(process.argv[1]).href === url;
const smoke = process.argv.includes('--smoke');
const samples = smoke ? 2 : 10;
const round = (n) => Number(n.toPrecision(6));

// Time whole batches. A workload may supply a narrower interval (interactive latency).
/** @param {string} scenario @param {number} operations @param {()=>Promise<void|number>|void|number} work */
export async function measure(scenario, operations, work) {
  await work();
  const times = [];
  const heap = process.memoryUsage().heapUsed;
  for (let i = 0; i < samples; i++) {
    const start = performance.now();
    const interval = await work();
    times.push(interval ?? performance.now() - start);
  }
  const heapDeltaBytes = process.memoryUsage().heapUsed - heap;
  times.sort((a, b) => a - b);
  const mean = times.reduce((a, b) => a + b, 0) / samples;
  const percentile = (p) => round(times[Math.ceil(samples * p) - 1]);
  return {
    scenario,
    operations,
    samples,
    p50Ms: percentile(0.5),
    p95Ms: percentile(0.95),
    meanMs: round(mean),
    opsSec: round((1000 * operations) / mean),
    heapDeltaBytes,
  };
}

function execute(command, args) {
  // Corepack is a .cmd shim on Windows. Only the fixed suite commands use cmd.
  const shim = process.platform === 'win32' && command === 'corepack';
  const executable = shim ? 'cmd.exe' : command;
  const argv = shim ? ['/d', '/c', 'corepack', ...args] : args;
  const result = spawnSync(executable, argv, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(command + ' failed: ' + result.status);
  return result.stdout;
}
function run(name) {
  const raw = execute('corepack', [
    'pnpm',
    '--filter',
    '@readest/readest-app',
    'exec',
    'tsx',
    'bench/' + name + '.bench.ts',
    ...(smoke ? ['--smoke'] : []),
  ]);
  return JSON.parse(raw.trim().split('\n').at(-1));
}
// Keep the original strip-types discovery path free of app aliases and TS transforms.
export async function suite(url, name, description, work) {
  if (direct(url)) console.log(JSON.stringify(await work()));
  return {
    name,
    description,
    run: async () =>
      run(name).map((row) => ({
        scenario: row.scenario,
        unit: 'ms',
        value: row.meanMs,
        meta: { opsSec: row.opsSec },
      })),
  };
}

if (direct(import.meta.url)) {
  const rows = ['english-learning', 'ai-pipeline', 'local-first-sync'].flatMap((name) =>
    run(name).map((row) => ({ suite: name, ...row })),
  );
  function measureDictionary() {
    const log = execute('cargo', [
      'test',
      '--locked',
      '-p',
      'Readest',
      '--release',
      '--lib',
      'dict_engine::tests::warm_lookup_latency',
      '--',
      '--nocapture',
    ]);
    const match = /StarDict warm lookup: ([\d.]+) µs\/op \((\d+) iterations\)/.exec(log);
    if (!match) throw Error('Missing Rust measurement: ' + log);
    const us = Number(match[1]);
    rows.push({
      suite: 'dict_engine',
      scenario: 'Warm StarDict',
      operations: Number(match[2]),
      samples: 1,
      meanMs: (us * Number(match[2])) / 1000,
      opsSec: round(1e6 / us),
      details: { usPerLookup: us },
    });
  }
  let rustError;
  if (!smoke) {
    try {
      measureDictionary();
    } catch (error) {
      // Preserve successful JS measurements without masking a native build failure.
      rustError = error.message;
      process.exitCode = 1;
    }
  }
  console.log(
    JSON.stringify(
      {
        node: process.version,
        cpu: cpus()[0]?.model,
        platform: process.platform,
        arch: process.arch,
        smoke,
        rustError,
        rows,
      },
      null,
      2,
    ),
  );
  console.log(
    '\n|Suite|Batch|Ops|p50 ms|p95 ms|Mean ms|Ops/s|Heap Δ B|Details|\n|---|---|---:|---:|---:|---:|---:|---:|---|',
  );
  for (const r of rows)
    console.log(
      '|' +
        [
          r.suite,
          r.scenario,
          r.operations,
          r.p50Ms ?? '—',
          r.p95Ms ?? '—',
          r.meanMs,
          r.opsSec,
          r.heapDeltaBytes ?? '—',
          Object.entries(r.details ?? {})
            .map(([k, v]) => k + '=' + v)
            .join(', '),
        ].join('|') +
        '|',
    );
  if (rustError) console.log('\nRust benchmark failed. See stderr for details.');
}
