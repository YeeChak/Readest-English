export * from './types';
export * from './chatgptOAuth';
export * from './providers';
export * from './importReadFrogConfig';
export * from './cache';
export * from './requestPool';
export * from './router';
export * from './prompts';
export * from './analyzer';
export * from './pretranslator';
export { useAIUnifiedStore, type AIUnifiedSettings } from '@/store/aiUnifiedStore';
import { defaultRouter } from './router';
import {
  runTask,
  translateWithContext,
  analyzeComplexSentence,
  explainWordInContext,
} from './analyzer';
import { PretranslationQueue } from './pretranslator';
import { listProviderModels, testConnection } from './providers';
const service = {
  router: defaultRouter,
  cache: defaultRouter.cache,
  pool: defaultRouter.pool,
  complete: defaultRouter.complete.bind(defaultRouter),
  stream: defaultRouter.stream.bind(defaultRouter),
  runTask,
  translateWithContext,
  analyzeComplexSentence,
  explainWordInContext,
  testConnection,
  listModels: listProviderModels,
  PretranslationQueue,
};
export function getUnifiedAIService() {
  return service;
}
