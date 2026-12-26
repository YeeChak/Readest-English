import { isFeatureEnabled } from '@/services/features/registry';
import type { Transformer } from './types';
import { footnoteTransformer } from './footnote';
import { languageTransformer } from './language';
import { whitespaceTransformer } from './whitespace';
import { blankLinesTransformer } from './blankLines';
import { sanitizerTransformer } from './sanitizer';
import { styleTransformer } from './style';
import { nbspTransformer } from './nbsp';
import { epubSwitchTransformer } from './epubSwitch';

function optional(name: string, load: () => Promise<Transformer>): Transformer {
  return {
    name,
    async transform(ctx, options) {
      if (!isFeatureEnabled('advancedTypography')) return ctx.content;
      return (await load()).transform(ctx, options);
    },
  };
}
export const availableTransformers: Transformer[] = [
  epubSwitchTransformer,
  optional('punctuation', async () => (await import('./punctuation')).punctuationTransformer),
  footnoteTransformer,
  languageTransformer,
  styleTransformer,
  whitespaceTransformer,
  blankLinesTransformer,
  sanitizerTransformer,
  optional('simplecc', async () => (await import('./simplecc')).simpleccTransformer),
  nbspTransformer,
  optional('warichu', async () => (await import('./warichu')).warichuTransformer),
  // Add more transformers here
];
