// @vitest-environment happy-dom
/**
 * TranslatorPopup error reporting (#5823): a failed lookup must say why it
 * failed, not just "try again later", and must only blame a missing login
 * when the provider actually needs one.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { TranslationProvider } from '@/services/translators/types';
import { useAIUnifiedStore as ai, getUnifiedAIService } from '@/services/ai/unified';
import { AIRequestError, missingPrimary } from '@/services/ai/unified/providerError';
import { ProviderError } from '@/services/ai/unified/providerError';

afterEach(cleanup);

const mockTranslate = vi.fn();
const mockSaveViewSettings = vi.fn();
const mockSetSettings = vi.fn();
let mockViewSettings: { translateSourceLang?: string; translationProvider?: string } = {};
let mockGlobalProvider = 'azure';
let mockTargetLang = 'zh';
let mockLocale = 'zh-Hans';
const mockTranslatorTarget = vi.fn();

vi.mock('@/i18n/i18n', () => ({
  default: {
    get resolvedLanguage() {
      return mockLocale;
    },
    language: 'en',
  },
}));

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: {} }),
}));

vi.mock('@/store/readerStore', () => ({
  useReaderStore: () => ({ getViewSettings: () => mockViewSettings }),
}));

vi.mock('@/helpers/settings', () => ({
  saveViewSettings: (...args: unknown[]) => mockSaveViewSettings(...args),
}));
let mockToken: string | null = 'readest-token';
let mockTranslator: Partial<TranslationProvider> = { name: 'azure', label: 'Azure Translator' };
let mockTranslators: Partial<TranslationProvider>[] = [mockTranslator];

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (s: string) => s,
}));

vi.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ token: mockToken }),
}));

// The mock tokens are not JWTs, so stand in for the premium check.
vi.mock('@/utils/access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/access')>()),
  isCustomTranslatorAllowed: (token: string | null) => token === 'premium-token',
}));

vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: () => ({
    settings: {
      globalReadSettings: {
        translateTargetLang: mockTargetLang,
        translationProvider: mockGlobalProvider,
      },
    },
    setSettings: mockSetSettings,
  }),
}));

vi.mock('@/hooks/useTranslator', () => ({
  useTranslator: ({ provider, targetLang }: { provider: string; targetLang: string }) => {
    mockTranslatorTarget(targetLang);
    const translator = mockTranslators.find((t) => t.name === provider) ?? mockTranslators[0];
    return { translate: mockTranslate, translator, translators: mockTranslators, loading: false };
  },
}));

vi.mock('@/services/translators', () => ({
  getTranslators: () => mockTranslators,
  isTranslatorAvailable: () => true,
  getTranslatorDisplayLabel: (t: TranslationProvider) => t.label,
}));

vi.mock('@/components/Popup', () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

const renderPopup = async (initialTab?: 'translate' | 'syntax', selectionRange?: Range) => {
  const { default: TranslatorPopup } = await import(
    '@/app/reader/components/annotator/TranslatorPopup'
  );
  return render(
    <TranslatorPopup
      initialTab={initialTab}
      selectionRange={selectionRange}
      bookKey='book-1'
      text='cohort'
      position={{ point: { x: 0, y: 0 } }}
      trianglePosition={{ point: { x: 0, y: 0 }, dir: 'up' }}
      popupWidth={300}
      popupHeight={200}
    />,
  );
};

describe('TranslatorPopup error reporting', () => {
  beforeEach(() => {
    mockTranslate.mockReset();
    mockToken = 'readest-token';
    mockTranslator = { name: 'azure', label: 'Azure Translator' };
    mockTranslators = [mockTranslator];
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('shows the provider error alongside the generic message', async () => {
    mockTranslate.mockRejectedValue(new Error('bing translate failed with status 400'));
    await renderPopup();

    expect(
      await screen.findByText('Unable to fetch the translation. Try again later.'),
    ).toBeTruthy();
    expect(screen.getByText('bing translate failed with status 400')).toBeTruthy();
  });

  it('does not ask a logged-out user to log in when the provider needs no login', async () => {
    mockToken = null;
    mockTranslate.mockRejectedValue(new Error('bing translate failed with status 500'));
    await renderPopup();

    expect(
      await screen.findByText('Unable to fetch the translation. Try again later.'),
    ).toBeTruthy();
    expect(screen.queryByText(/Please log in first/)).toBeNull();
    expect(screen.getByText('bing translate failed with status 500')).toBeTruthy();
  });
});

describe('TranslatorPopup translated text', () => {
  it.each([
    ['It&#39;ll be alright', "It'll be alright"],
    ['It&#x27;ll be alright', "It'll be alright"],
    ['It&apos;ll be &quot;alright&quot; &amp; fine', 'It\'ll be "alright" & fine'],
    ["It'll be alright", "It'll be alright"],
    ['Literal &amp;#39;', 'Literal &#39;'],
    ['&lt;b&gt;alright&lt;/b&gt;', '<b>alright</b>'],
    ['</textarea><img src=x onerror=alert(1)>', '</textarea><img src=x onerror=alert(1)>'],
  ])('displays %s as plain text', async (response, expected) => {
    mockTranslate.mockResolvedValue([response]);
    await renderPopup();

    const translated = await screen.findByText(expected);
    expect(translated.textContent).toBe(expected);
    expect(translated.childElementCount).toBe(0);
  });
});

describe('TranslatorPopup text direction', () => {
  it('lets the source and translated paragraphs take their direction from their text', async () => {
    mockTranslate.mockResolvedValue(['שלום, עולם!']);
    await renderPopup();

    const translated = await screen.findByText('שלום, עולם!');
    expect(translated.getAttribute('dir')).toBe('auto');
    expect(screen.getByText('cohort').getAttribute('dir')).toBe('auto');
  });
});

describe('TranslatorPopup source language', () => {
  beforeEach(() => {
    mockViewSettings = {};
    mockSaveViewSettings.mockReset();
    mockSetSettings.mockReset();
    mockTranslate.mockResolvedValue(['translation']);
  });

  it('defaults to Auto Detect when the view has no saved source language', async () => {
    await renderPopup();
    expect((screen.getAllByRole('combobox')[0] as HTMLSelectElement).value).toBe('AUTO');
  });

  it('restores the source language when the popup is reopened', async () => {
    mockViewSettings = { translateSourceLang: 'fr' };
    const popup = await renderPopup();
    expect((screen.getAllByRole('combobox')[0] as HTMLSelectElement).value).toBe('fr');
    popup.unmount();
    await renderPopup();
    expect((screen.getAllByRole('combobox')[0] as HTMLSelectElement).value).toBe('fr');
  });

  it.each(['fr', 'AUTO'])('saves %s only to the current view', async (language) => {
    mockViewSettings = { translateSourceLang: 'de' };
    await renderPopup();
    fireEvent.change(screen.getAllByRole('combobox')[0]!, { target: { value: language } });
    expect(mockSaveViewSettings).toHaveBeenCalledWith(
      {},
      'book-1',
      'translateSourceLang',
      language,
      true,
      false,
    );
    expect(mockSetSettings).not.toHaveBeenCalled();
    expect((screen.getAllByRole('combobox')[0] as HTMLSelectElement).value).toBe(language);
  });
});

describe('TranslatorPopup provider list', () => {
  afterEach(() => {
    ai.setState(ai.getInitialState(), true);
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    mockGlobalProvider = 'azure';
    mockTargetLang = 'zh';
    mockLocale = 'zh-Hans';
    mockViewSettings = {};
  });

  beforeEach(() => {
    mockTranslate.mockReset().mockResolvedValue(['译文']);
    mockTranslator = { name: 'azure', label: 'Azure Translator' };
    mockTranslators = [
      { name: 'deepl', label: 'DeepL' },
      mockTranslator,
      { name: 'google', label: 'Google Translate' },
      { name: 'custom:x', label: 'Ollama' },
      { name: 'custom:deepl', label: 'My DeepL' },
    ];
  });

  const routeSelection = () => {
    ai.getState().upsertProfile({
      id: 'ds',
      name: 'DeepSeek',
      kind: 'openai-compatible',
      enabled: true,
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: '',
      defaultModel: 'default',
      updatedAt: 1,
    });
    ai.getState().setTaskRoute('translate_selection', {
      primaryProfileId: 'ds',
      primaryModel: 'deepseek-chat',
      fallbackChain: [],
    });
    return vi.spyOn(getUnifiedAIService(), 'translateWithContext').mockResolvedValue('AI 译文');
  };

  it.each([
    [
      new ProviderError('ChatGPT session expired. Please sign in again in AI Settings.', 401),
      'ChatGPT session expired. Please sign in again in AI Settings.',
    ],
    [new ProviderError('Invalid API key', 401), 'Error: Invalid API key'],
    [new Error('Network unreachable'), 'Error: Network unreachable'],
  ])('shows the specific syntax error for %s', async (error, message) => {
    routeSelection();
    ai.getState().setTaskRoute('grammar_analysis', {
      primaryProfileId: 'ds',
      primaryModel: 'deepseek-chat',
      fallbackChain: [],
    });
    vi.spyOn(getUnifiedAIService(), 'analyzeComplexSentence').mockRejectedValue(error);
    await renderPopup('syntax');
    expect((await screen.findByRole('alert')).textContent).toBe(message);
  });

  it('does not send a selection to the default translator if the AI primary was session-only', async () => {
    const translate = routeSelection();
    ai.getState().setTaskRoute('translate_selection', {
      primaryProfileId: 'gone',
      fallbackChain: [{ profileId: 'ds' }],
    });
    await renderPopup();
    expect(await screen.findByText(missingPrimary)).toBeTruthy();
    expect(mockTranslate).not.toHaveBeenCalled();
    expect(translate).not.toHaveBeenCalled();
  });

  it('keeps a streamed fragment beside its truncation warning', async () => {
    const text = 'The AI response was cut short. Increase the output limit or shorten the text.';
    routeSelection().mockImplementationOnce(async (request) => {
      request.onChunk?.('因为');
      throw new AIRequestError(text);
    });
    await renderPopup();
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.getByText('因为')).toBeTruthy();
    expect(screen.queryByText('Cache hit')).toBeNull();
  });

  it('keeps only the selected paragraph for both tasks while native handles are hidden', async () => {
    const translate = routeSelection();
    ai.getState().setTaskRoute('grammar_analysis', {
      primaryProfileId: 'ds',
      primaryModel: 'deepseek-chat',
      fallbackChain: [],
    });
    const analyze = vi
      .spyOn(getUnifiedAIService(), 'analyzeComplexSentence')
      .mockImplementation(() => new Promise(() => {}));
    const page = render(
      <article>
        <p>Before</p>
        <p>
          A <em>cohort</em> of students.
        </p>
        <p>After</p>
      </article>,
    ).container;
    const range = document.createRange();
    range.selectNodeContents(page.querySelector('em')!);
    await renderPopup('translate', range);
    expect(await screen.findByText('AI 译文')).toBeTruthy();
    fireEvent.click(screen.getByTestId('syntax-tab'));
    const context = expect.objectContaining({ surroundingContext: 'A cohort of students.' });
    expect(translate).toHaveBeenCalledWith(context);
    expect(analyze).toHaveBeenCalledWith(context);
  });

  it('bounds context to 400 characters on either side of the actual occurrence', async () => {
    const translate = routeSelection();
    const page = render(<p>{'cohort' + 'a'.repeat(500) + 'cohort' + 'b'.repeat(500)}</p>).container;
    const node = page.querySelector('p')!.firstChild!;
    const range = document.createRange();
    range.setStart(node, 506);
    range.setEnd(node, 512);
    await renderPopup('translate', range);
    expect(await screen.findByText('AI 译文')).toBeTruthy();
    expect(translate).toHaveBeenCalledWith(
      expect.objectContaining({ surroundingContext: 'a'.repeat(400) + 'cohort' + 'b'.repeat(400) }),
    );
  });

  it.each([
    ['', 'zh-Hans'],
    ['EN', 'zh-CN'],
    ['invalid', 'zh-CN'],
  ])('treats saved target "%s" as System Language in %s', async (saved, locale) => {
    mockTargetLang = saved;
    mockLocale = locale;
    const translate = routeSelection();
    await renderPopup();
    expect(await screen.findByText('AI 译文')).toBeTruthy();
    expect(screen.getAllByRole('combobox')[1]).toHaveProperty('value', '');
    expect(translate).toHaveBeenCalledWith(expect.objectContaining({ targetLang: locale }));
    expect(mockTranslatorTarget).toHaveBeenLastCalledWith(locale);
  });

  it.each([
    'translate',
    'syntax',
  ] as const)('only runs the selected task on %s entry and reuses a completed translation', async (initialTab) => {
    const translate = routeSelection();
    ai.getState().setTaskRoute('grammar_analysis', {
      primaryProfileId: 'ds',
      primaryModel: 'deepseek-chat',
      fallbackChain: [],
    });
    const analyze = vi
      .spyOn(getUnifiedAIService(), 'analyzeComplexSentence')
      .mockImplementation(() => new Promise(() => {}));
    await renderPopup(initialTab);
    if (initialTab === 'syntax') await waitFor(() => expect(analyze).toHaveBeenCalledOnce());
    else expect(analyze).not.toHaveBeenCalled();
    expect(translate).toHaveBeenCalledTimes(initialTab === 'translate' ? 1 : 0);
    expect(mockTranslate).not.toHaveBeenCalled();
    if (initialTab === 'syntax') fireEvent.click(screen.getByTestId('translate-tab'));
    expect(await screen.findByText('AI 译文')).toBeTruthy();
    fireEvent.click(screen.getByTestId('syntax-tab'));
    expect(screen.queryByText('AI 译文')).toBeNull();
    // The syntax panel loads on demand, even when this test runs first.
    await waitFor(() => expect(analyze.mock.calls.at(-1)?.[0].signal?.aborted).toBe(false));
    fireEvent.click(screen.getByTestId('translate-tab'));
    expect(analyze.mock.calls.at(-1)![0].signal?.aborted).toBe(true);
    expect(screen.getByText('AI 译文')).toBeTruthy();
    expect(translate).toHaveBeenCalledTimes(1);
  });

  it('keeps a completed syntax panel and its scroll offset when returning from translation', async () => {
    routeSelection();
    ai.getState().setTaskRoute('grammar_analysis', {
      primaryProfileId: 'ds',
      primaryModel: 'deepseek-chat',
      fallbackChain: [],
    });
    const analyze = vi.spyOn(getUnifiedAIService(), 'analyzeComplexSentence').mockResolvedValue({
      naturalTranslation: '同一群体',
      literalStructure: { subject: '', verb: '', object: '', coreMeaning: '' },
      clauses: [],
      grammarPoints: [],
      idiomsAndCollocations: [],
      keyVocabulary: [],
    });
    await renderPopup('translate');
    expect(screen.queryByTestId('syntax-analysis')).toBeNull();
    fireEvent.click(screen.getByTestId('syntax-tab'));
    await screen.findByText('同一群体');
    const panel = screen.getByTestId('syntax-analysis');
    panel.scrollTop = 125;
    fireEvent.click(screen.getByTestId('translate-tab'));
    expect(panel.hidden).toBe(true);
    fireEvent.click(screen.getByTestId('syntax-tab'));
    expect(panel.hidden).toBe(false);
    expect(screen.getByTestId('syntax-analysis').scrollTop).toBe(125);
    expect(analyze).toHaveBeenCalledOnce();
  });

  it('cancels an ordinary provider on tab switch and retries only when requested again', async () => {
    mockTranslate.mockImplementationOnce(() => new Promise(() => {}));
    await renderPopup();
    const signal = mockTranslate.mock.calls[0]![1].signal;
    expect(signal.aborted).toBe(false);
    fireEvent.click(screen.getByTestId('syntax-tab'));
    expect(signal.aborted).toBe(true);
    fireEvent.click(screen.getByTestId('translate-tab'));
    expect(await screen.findByText('译文')).toBeTruthy();
    expect(mockTranslate).toHaveBeenCalledTimes(2);
  });

  it('discards an interrupted translation and fetches again on tab return', async () => {
    const translate = routeSelection().mockImplementationOnce(() => new Promise(() => {}));
    await renderPopup();
    const signal = translate.mock.calls[0]![0].signal;
    fireEvent.click(screen.getByTestId('syntax-tab'));
    expect(signal?.aborted).toBe(true);
    fireEvent.click(screen.getByTestId('translate-tab'));
    expect(await screen.findByText('AI 译文')).toBeTruthy();
    expect(translate).toHaveBeenCalledTimes(2);
  });

  it('allows retry after an unsuccessful translation on tab return', async () => {
    mockTranslate.mockRejectedValueOnce(new Error('offline'));
    await renderPopup();
    expect(await screen.findByText('offline')).toBeTruthy();
    fireEvent.click(screen.getByTestId('syntax-tab'));
    fireEvent.click(screen.getByTestId('translate-tab'));
    expect(await screen.findByText('译文')).toBeTruthy();
    expect(mockTranslate).toHaveBeenCalledTimes(2);
  });

  it('keeps the model and thinking controls together when a cached translation arrives', async () => {
    routeSelection().mockImplementation(async ({ onResult }) => {
      onResult?.({
        cached: true,
        model: 'deepseek-chat',
        providerId: 'ds',
        usedFallback: false,
        latencyMs: 1,
        result: 'AI 译文',
      });
      return 'AI 译文';
    });
    await renderPopup();
    expect(await screen.findByText('AI 译文')).toBeTruthy();
    const service = screen.getByRole('combobox', { name: 'Translation Service' });
    const model = screen.getByText('deepseek-chat');
    const footer = screen.getByTestId('translate-thinking-select').parentElement!;
    expect(footer.contains(model)).toBe(true);
    expect(model.closest('label')?.control).toBe(service);
    expect(footer.contains(screen.getByText('Cache hit'))).toBe(false);
    expect(screen.getByRole('combobox', { name: 'Original Text' })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Translated Text' })).toBeTruthy();
    fireEvent.change(service, { target: { value: 'google' } });
    expect(await screen.findByText('译文')).toBeTruthy();
    expect(screen.queryByText('Cache hit')).toBeNull();
    expect(screen.queryByTestId('translate-thinking-select')).toBeNull();
  });

  it('retranslates with the selected thinking depth and can return to inheritance', async () => {
    const translate = routeSelection().mockImplementation(
      async () => ai.getState().routes.translate_selection?.thinking ?? 'inherited',
    );
    await renderPopup();
    expect(await screen.findByText('inherited')).toBeTruthy();
    const select = screen.getByTestId('translate-thinking-select');
    expect(select.getAttribute('aria-label')).toBe('Thinking Depth');
    fireEvent.change(select, { target: { value: 'high' } });
    expect(await screen.findByText('high')).toBeTruthy();
    expect(ai.getState().routes.translate_selection).toMatchObject({
      thinking: 'high',
      primaryModel: 'deepseek-chat',
    });
    fireEvent.change(select, { target: { value: '' } });
    expect(await screen.findByText('inherited')).toBeTruthy();
    expect(ai.getState().routes.translate_selection?.thinking).toBeUndefined();
    expect(translate).toHaveBeenCalledTimes(3);
  });

  it('shows live reasoning and collapses it when the translation arrives', async () => {
    let finish!: (text: string) => void;
    routeSelection().mockImplementation(({ onReasoning }) => {
      onReasoning?.('thinking', 'thinking');
      return new Promise<string>((resolve) => {
        finish = resolve;
      });
    });
    await renderPopup();
    const panel = (await screen.findByText('thinking')).closest('.rf-reveal')!;
    expect(panel.getAttribute('aria-hidden')).toBe('false');
    finish('AI 译文');
    await screen.findByText('AI 译文');
    expect(panel.getAttribute('aria-hidden')).toBe('true');
  });

  it.each(['en', 'zh', 'zh-CN', 'fr'])('preserves the saved target %s', async (saved) => {
    mockTargetLang = saved;
    const translate = routeSelection();
    await renderPopup();
    expect(await screen.findByText('AI 译文')).toBeTruthy();
    expect(screen.getAllByRole('combobox')[1]).toHaveProperty('value', saved);
    expect(translate).toHaveBeenCalledWith(expect.objectContaining({ targetLang: saved }));
  });

  it.each([
    'azure',
    'deepl',
    'google',
    'custom:x',
  ])('prefers a routed model only over defaults (%s)', async (saved) => {
    mockGlobalProvider = saved;
    const translate = routeSelection();
    await renderPopup();
    expect(mockTranslatorTarget).toHaveBeenLastCalledWith('zh');
    const auto = saved === 'azure' || saved === 'deepl';
    expect(!!screen.queryByTestId('translate-thinking-select')).toBe(auto);
    expect(screen.getAllByRole('combobox')[2]).toHaveProperty('value', auto ? 'unified-ai' : saved);
    expect(
      screen.getByRole('option', { name: /Unified AI.*DeepSeek.*deepseek-chat/ }),
    ).toBeTruthy();
    expect(await screen.findByText(auto ? 'AI 译文' : '译文')).toBeTruthy();
    expect(translate).toHaveBeenCalledTimes(auto ? 1 : 0);
  });

  it('starts legacy Tauri lookups on Microsoft and lets an explicit DeepL failure retry there', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_PLATFORM', 'tauri');
    mockGlobalProvider = 'deepl';
    mockViewSettings = { translationProvider: 'deepl' };
    await renderPopup();
    const select = screen.getAllByRole('combobox')[2]!;
    expect(select).toHaveProperty('value', 'azure');
    expect(await screen.findByText('译文')).toBeTruthy();
    mockTranslate.mockRejectedValueOnce(new Error('DeepL proxy unavailable'));
    fireEvent.change(select, { target: { value: 'deepl' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Switch to Microsoft Translator' }));
    expect(select).toHaveProperty('value', 'azure');
    expect(await screen.findByText('译文')).toBeTruthy();
  });

  it.each([
    ['tauri', 'custom:deepl'],
    ['web', 'deepl'],
  ])('keeps %s selections of %s', async (platform, provider) => {
    vi.stubEnv('NEXT_PUBLIC_APP_PLATFORM', platform);
    mockGlobalProvider = provider;
    await renderPopup();
    expect(screen.getAllByRole('combobox')[2]).toHaveProperty('value', provider);
  });

  it('keeps a custom DeepL selection for the book over the legacy Tauri default', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_PLATFORM', 'tauri');
    mockGlobalProvider = 'deepl';
    mockViewSettings = { translationProvider: 'custom:deepl' };
    await renderPopup();
    expect(screen.getAllByRole('combobox')[2]).toHaveProperty('value', 'custom:deepl');
  });

  it('offers configured translators without login', async () => {
    mockToken = null;
    await renderPopup();
    for (const name of ['Azure Translator', 'Google Translate', 'Ollama', 'Unified AI']) {
      expect(screen.getByRole('option', { name })).toHaveProperty('disabled', false);
    }
  });
});
