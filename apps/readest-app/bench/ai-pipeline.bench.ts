import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { measure, suite } from './run-edition-benchmarks.mjs';

export default await suite(
  import.meta.url,
  'ai-pipeline',
  'AI routing, priority and streaming',
  async () => {
    // This suite runs in its own process. Keep Zustand persistence off disk.
    Object.defineProperty(globalThis, 'localStorage', {
      value: { getItem: () => null, setItem() {}, removeItem() {} },
    });
    const {
      AIRouter,
      RequestPool,
      parsePartialJSON: parsePartial,
      useAIUnifiedStore: store,
    } = await import('@/services/ai/unified');
    const original = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => {
      calls++;
      await delay(5);
      return Response.json({ choices: [{ message: { content: 'translated' } }] });
    };
    try {
      store.getState().configure({
        profiles: [
          {
            id: 'mock',
            name: 'Mock',
            enabled: true,
            kind: 'openai-compatible',
            baseUrl: 'https://mock.invalid/v1',
            apiKey: 'mock',
            defaultModel: 'mock',
            updatedAt: 1,
          },
        ],
        routes: { translate_selection: { primaryProfileId: 'mock', fallbackChain: [] } },
      });
      const request = {
        task: 'translate_selection' as const,
        text: 'She picked the book up.',
        targetLang: 'zh',
      };
      const router = new AIRouter();
      let sequence = 0;
      const miss = await measure('Mock miss (5 ms timer)', 1, async () => {
        assert(!(await router.complete({ ...request, text: request.text + sequence++ })).cached);
      });
      await router.complete(request);
      const hit = await measure('L1 hit', 1, async () => {
        assert((await router.complete(request)).cached);
      });
      const burst = async (shared: boolean) => {
        let upstream = 0;
        const row = await measure(
          shared ? 'Shared router' : 'Independent routers',
          50,
          async () => {
            const before = calls;
            const group = new AIRouter();
            const responses = await Promise.all(
              Array.from({ length: 50 }, () => (shared ? group : new AIRouter()).complete(request)),
            );
            upstream = calls - before;
            assert.equal(upstream, shared ? 1 : 50);
            assert(responses.every((r) => r.result === 'translated'));
          },
        );
        return { ...row, details: { upstream } };
      };
      const baseline = await burst(false);
      const shared = await burst(true);
      const priority = await measure('Interactive under prefetch', 1, async () => {
        const pool = new RequestPool(2, 1);
        const gate = Promise.withResolvers<void>();
        let activePrefetch = 0;
        let startedInteractive = false;
        const submit = async (key: string, background: boolean) => {
          for await (const _chunk of pool.subscribe(
            key,
            background ? 'prefetch' : 'interactive',
            async () => {
              if (background) {
                activePrefetch++;
                await gate.promise;
                activePrefetch--;
              } else {
                startedInteractive = true;
                await delay(1);
              }
            },
          )) {
            /* drain */
          }
        };
        const background = Array.from({ length: 41 }, (_, i) => submit(String(i), true));
        const start = performance.now();
        const interactive = submit('lookup', false);
        // RequestPool starts producers in a microtask. Check reservation, not wall time.
        await Promise.resolve();
        assert.equal(activePrefetch, 1);
        assert(startedInteractive);
        await interactive;
        const elapsed = performance.now() - start;
        gate.resolve();
        await Promise.all(background);
        return elapsed;
      });
      const json = JSON.stringify({
        naturalTranslation: '她拿起了书。',
        literalStructure: {
          subject: 'She',
          verb: 'picked up',
          object: 'the book',
          coreMeaning: 'lifted',
        },
        clauses: [{ text: request.text, role: 'main', functionNote: 'action' }],
        grammarPoints: [
          { pattern: 'pick something up', explanation: 'separable verb', example: request.text },
        ],
        idiomsAndCollocations: [],
        keyVocabulary: [],
      });
      const chunks = Array.from({ length: Math.ceil(json.length / 9) }, (_, i) =>
        json.slice(0, (i + 1) * 9),
      );
      const parser = await measure('Progressive JSON', chunks.length, async () => {
        let result;
        for (const chunk of chunks) result = await parsePartial(chunk);
        assert.equal(result?.naturalTranslation, '她拿起了书。');
      });
      return [
        miss,
        { ...hit, details: { speedup: Number((miss.meanMs / hit.meanMs).toFixed(2)) } },
        baseline,
        {
          ...shared,
          details: {
            ...shared.details,
            callSavingsPct: 100 * (1 - shared.details.upstream / baseline.details.upstream),
            latencySavingsPct: Number((100 * (1 - shared.meanMs / baseline.meanMs)).toFixed(2)),
          },
        },
        { ...priority, details: { queuedPrefetch: 40 } },
        parser,
      ];
    } finally {
      globalThis.fetch = original;
    }
  },
);
