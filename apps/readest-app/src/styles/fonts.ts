import environmentConfig, { isTauriAppPlatform } from '@/services/environment';
import { getRuntimeConfig } from '@/services/runtimeConfig';
import type { ViewSettings } from '@/types/book';
import { isCJKEnv } from '@/utils/misc';
import { getFilename } from '@/utils/path';
import { md5Fingerprint } from '@/utils/md5';

export type FontFormat = 'ttf' | 'otf' | 'woff' | 'woff2';

const basicGoogleFonts = [
  { family: 'Bitter', weights: 'ital,wght@0,100..900;1,100..900' },
  { family: 'Fira Code', weights: 'wght@300..700' },
  { family: 'Literata', weights: 'ital,opsz,wght@0,7..72,200..900;1,7..72,200..900' },
  { family: 'Merriweather', weights: 'ital,opsz,wght@0,18..144,300..900;1,18..144,300..900' },
  { family: 'Noto Sans', weights: 'ital,wght@0,100..900;1,100..900' },
  { family: 'Open Sans', weights: 'ital,wght@0,300..800;1,300..800' },
  { family: 'Roboto', weights: 'ital,wght@0,100..900;1,100..900' },
  { family: 'Roboto Slab', weights: 'ital,wght@0,100..900;1,100..900' },
  { family: 'Vollkorn', weights: 'ital,wght@0,400..900;1,400..900' },
  { family: 'PT Sans', weights: 'ital,wght@0,400;0,700;1,400;1,700' },
  { family: 'PT Serif', weights: 'ital,wght@0,400;0,700;1,400;1,700' },
  { family: 'PT Mono', weights: '' },
];

const cjkGoogleFonts = [
  { family: 'LXGW WenKai TC', weights: '' },
  { family: 'Noto Sans SC', weights: '' },
  { family: 'Noto Sans TC', weights: '' },
  { family: 'Noto Serif JP', weights: '' },
];

const googleFontsUrl = (fonts: typeof basicGoogleFonts) =>
  `https://fonts.googleapis.com/css2?${fonts
    .map(
      ({ family, weights }) =>
        `family=${encodeURIComponent(family)}${weights ? `:${weights}` : ''}`,
    )
    .join('&')}&display=swap`;

const basicFontsUrl = googleFontsUrl(basicGoogleFonts);

// CJK bundles Readest serves itself. The default CDN only answers CORS for
// readest.com origins, so a self-hosted deployment on a custom domain gets each
// of these blocked unless it points FONT_BASE_URL at a host it controls (#5550).
const hostedCJKFonts = [
  'Huiwen-MinchoGBK',
  'KingHwa_OldSong',
  'Source Han Serif CN',
  'GuanKiapTsingKhai-T',
];

const DEFAULT_FONT_BASE_URL = 'https://storage.readest.com/public/font/dist';

const getFontBaseUrl = () =>
  (getRuntimeConfig()?.fontBaseUrl || DEFAULT_FONT_BASE_URL).replace(/\/+$/, '');

const standardCJKFallback = 'LXGW WenKai GB Screen';
const cjkBundles = [
  {
    families: ['MiSans L3'],
    url: () =>
      'https://cdn.jsdelivr.net/npm/misans-webfont@1.0.4/misans-l3/misans-l3/result.min.css',
  },
  {
    families: [standardCJKFallback],
    url: () =>
      'https://cdnjs.cloudflare.com/ajax/libs/lxgw-wenkai-screen-web/1.520.0/lxgwwenkaigbscreen/result.css',
  },
  ...hostedCJKFonts.map((family) => ({
    families: [family],
    url: () => `${getFontBaseUrl()}/${encodeURIComponent(family)}/result.css`,
  })),
  {
    families: cjkGoogleFonts.map(({ family }) => family),
    url: () => googleFontsUrl(cjkGoogleFonts),
  },
];

const getAdditionalCJKFontFaces = () => `
  @font-face {
    font-family: "FangSong";
    font-display: swap;
    src: local("Fang Song"), local("FangSong"), local("Noto Serif CJK"), local("Source Han Serif SC VF"), url("https://db.onlinewebfonts.com/t/2ecbfe1d9bfc191c6f15c0ccc23cbd43.eot");
    src: url("https://db.onlinewebfonts.com/t/2ecbfe1d9bfc191c6f15c0ccc23cbd43.eot?#iefix") format("embedded-opentype"),
    url("https://db.onlinewebfonts.com/t/2ecbfe1d9bfc191c6f15c0ccc23cbd43.woff2") format("woff2"),
    url("https://db.onlinewebfonts.com/t/2ecbfe1d9bfc191c6f15c0ccc23cbd43.woff") format("woff"),
    url("https://db.onlinewebfonts.com/t/2ecbfe1d9bfc191c6f15c0ccc23cbd43.ttf") format("truetype"),
    url("https://db.onlinewebfonts.com/t/2ecbfe1d9bfc191c6f15c0ccc23cbd43.svg#FangSong") format("svg");
  }
  @font-face {
    font-family: "Kaiti";
    font-display: swap;
    src: local("Kai"), local("KaiTi"), local("AR PL UKai"), local("LXGW WenKai GB Screen"), url("https://db.onlinewebfonts.com/t/1ee9941f1b8c128110ca4307dda59917.eot");
    src: url("https://db.onlinewebfonts.com/t/1ee9941f1b8c128110ca4307dda59917.eot?#iefix")format("embedded-opentype"),
    url("https://db.onlinewebfonts.com/t/1ee9941f1b8c128110ca4307dda59917.woff2")format("woff2"),
    url("https://db.onlinewebfonts.com/t/1ee9941f1b8c128110ca4307dda59917.woff")format("woff"),
    url("https://db.onlinewebfonts.com/t/1ee9941f1b8c128110ca4307dda59917.ttf")format("truetype"),
    url("https://db.onlinewebfonts.com/t/1ee9941f1b8c128110ca4307dda59917.svg#STKaiti")format("svg");
  }
  @font-face {
    font-family: "Heiti";
    font-display: swap;
    src: local("Hei"), local("SimHei"), local("WenQuanYi Zen Hei"), local("Source Han Sans SC VF"), url("https://db.onlinewebfonts.com/t/a4948b9d43a91468825a5251df1ec58d.eot");
    src: url("https://db.onlinewebfonts.com/t/a4948b9d43a91468825a5251df1ec58d.eot?#iefix")format("embedded-opentype"),
    url("https://db.onlinewebfonts.com/t/a4948b9d43a91468825a5251df1ec58d.woff2")format("woff2"),
    url("https://db.onlinewebfonts.com/t/a4948b9d43a91468825a5251df1ec58d.woff")format("woff"),
    url("https://db.onlinewebfonts.com/t/a4948b9d43a91468825a5251df1ec58d.ttf")format("truetype"),
    url("https://db.onlinewebfonts.com/t/a4948b9d43a91468825a5251df1ec58d.svg#WenQuanYi Micro Hei")format("svg");
  }
  @font-face {
    font-family: "XiHeiti";
    font-display: swap;
    src: local("PingFang SC"), local("Microsoft YaHei"), local("WenQuanYi Micro Hei"), local("FZHei-B01"), url("https://db.onlinewebfonts.com/t/4f0b783ba4a1b381fc7e7af81ecab481.eot");
    src: url("https://db.onlinewebfonts.com/t/4f0b783ba4a1b381fc7e7af81ecab481.eot?#iefix")format("embedded-opentype"),
    url("https://db.onlinewebfonts.com/t/4f0b783ba4a1b381fc7e7af81ecab481.woff2")format("woff2"),
    url("https://db.onlinewebfonts.com/t/4f0b783ba4a1b381fc7e7af81ecab481.woff")format("woff"),
    url("https://db.onlinewebfonts.com/t/4f0b783ba4a1b381fc7e7af81ecab481.ttf")format("truetype"),
    url("https://db.onlinewebfonts.com/t/4f0b783ba4a1b381fc7e7af81ecab481.svg#STHeiti J Light")format("svg");
}
`;

// The WebView caches a Google Fonts stylesheet for a day and serves it stale
// for a week more, but the font files it lists for a year. Offline after that
// week a new section's stylesheet fails and its text falls back to the system
// font (#7580), so the apps keep the last loaded copy in the cache dir and
// mount it when the link fails. On the web the service worker caches it.
const googleFontsCssPath = (href: string) => `google-fonts/${md5Fingerprint(href)}.css`;
const keptFontCss = new Set<string>();

// Only sheets created here contain exclusively font declarations. The book's
// own links can mix @font-face, layout rules and orientation queries.
const fontNodes = new WeakSet<Node>();
export const isReaderFontSheet = (sheet: CSSStyleSheet) =>
  !!sheet.ownerNode && fontNodes.has(sheet.ownerNode);

const keepGoogleFontsCssOffline = (document: Document, link: HTMLLinkElement) => {
  if (!isTauriAppPlatform() || !link.href.startsWith('https://fonts.googleapis.com/')) return;
  link.addEventListener('load', async () => {
    if (keptFontCss.has(link.href)) return;
    try {
      const css = Array.from(link.sheet?.cssRules ?? [], (rule) => rule.cssText).join('\n');
      if (!css) return;
      keptFontCss.add(link.href);
      const appService = await environmentConfig.getAppService();
      await appService.writeFile(googleFontsCssPath(link.href), 'Cache', css);
    } catch {
      // Unreadable sheet or failed write: keep whatever copy is there, and
      // let a later load of this stylesheet try again.
      keptFontCss.delete(link.href);
    }
  });
  link.addEventListener('error', async () => {
    try {
      const appService = await environmentConfig.getAppService();
      const css = await appService.readFile(googleFontsCssPath(link.href), 'Cache', 'text');
      if (typeof css !== 'string' || !css) return;
      const style = document.createElement('style');
      style.textContent = css;
      fontNodes.add(style);
      link.after(style);
    } catch {
      // No copy kept yet.
    }
  });
};

const mountFontLink = (document: Document, url: string) => {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = url;
  link.crossOrigin = 'anonymous';
  keepGoogleFontsCssOffline(document, link);
  fontNodes.add(link);
  document.head.appendChild(link);
};

const cjkFamilies = cjkBundles.flatMap(({ families }) => families);
const cjkFamily = new RegExp(cjkFamilies.join('|'), 'i');
const cjkDeclaration = new RegExp(
  '(?:^|[;{])\\s*font(?:-family)?\\s*:[^;{}]*(' + cjkFamily.source + ')',
  'i',
);

// Translation, glosses and scripts can introduce new text after pagination.
const needsFullCatalog = (settings: Partial<ViewSettings>) =>
  settings.translationEnabled ||
  settings.wordLensEnabled ||
  settings.allowScript ||
  settings.userStylesheet;

// Keep the original grouped URLs for offline cache hits. A family switch may
// require one more stylesheet, but never remove a font from a laid-out page.
const deferredCJKFonts = new WeakMap<Document, typeof cjkBundles>();

export const activateSectionFonts = (doc: Document, settings: Partial<ViewSettings>) => {
  const pending = deferredCJKFonts.get(doc);
  if (!pending) return;
  const all = needsFullCatalog(settings);
  const selected = [
    settings.serifFont,
    settings.sansSerifFont,
    settings.monospaceFont,
    settings.defaultCJKFont !== standardCJKFallback ? settings.defaultCJKFont : undefined,
  ];
  const remaining = [];
  for (const bundle of pending) {
    if (all || bundle.families.some((family) => selected.includes(family))) {
      mountFontLink(doc, bundle.url());
    } else {
      remaining.push(bundle);
    }
  }
  if (remaining.length) deferredCJKFonts.set(doc, remaining);
  else deferredCJKFonts.delete(doc);
};

// Only skip bundles for known Western text. Leave mixed, unknown and empty
// chapters on the full fallback path. textContent never forces layout.
const westernText =
  /^[\p{ASCII}\u00a0-\u024f\u1e00-\u1eff\u2000-\u206f\u20a0-\u20cf\u2122\ufeff]+$/u;

const hasCJKRules = (rules: CSSRuleList): boolean => {
  for (const rule of rules) {
    if ('style' in rule && cjkFamily.test((rule as CSSStyleRule).style.fontFamily)) return true;
    if ('cssRules' in rule && hasCJKRules((rule as CSSGroupingRule).cssRules)) return true;
  }
  return false;
};

const canDeferCJKFonts = (doc: Document) => {
  const text = doc.body?.textContent;
  if (!text || !/\S/.test(text) || !westernText.test(text)) return false;
  // Match declarations, not the shared --serif / --sans-serif fallback lists.
  for (const el of doc.querySelectorAll('style, [style]')) {
    if (cjkDeclaration.test(el.getAttribute('style') ?? el.textContent ?? '')) return false;
  }
  for (const sheet of doc.styleSheets) {
    if (!sheet.href) continue;
    try {
      if (hasCJKRules(sheet.cssRules)) return false;
    } catch {
      return false; // Can't rule out a publisher font in an opaque stylesheet.
    }
  }
  return true;
};

export const mountAdditionalFonts = async (
  document: Document,
  isCJK = false,
  section?: Partial<ViewSettings>,
) => {
  // An SVG spine item has no <head> to mount into.
  if (!document.head) return;
  const mountCJKFonts = isCJK || isCJKEnv();
  const defer =
    section && !isCJK && mountCJKFonts && !needsFullCatalog(section) && canDeferCJKFonts(document);

  if (mountCJKFonts) {
    const style = document.createElement('style');
    style.textContent = getAdditionalCJKFontFaces();
    fontNodes.add(style);
    document.head.appendChild(style);
  }

  mountFontLink(document, basicFontsUrl);
  if (!mountCJKFonts) return;
  if (defer) {
    deferredCJKFonts.set(document, cjkBundles);
    activateSectionFonts(document, section);
    return;
  }
  cjkBundles.forEach((bundle) => mountFontLink(document, bundle.url()));
};

export type FontStyle = 'normal' | 'italic' | 'oblique';

export interface CustomFont {
  id: string;
  name: string;
  path: string;
  family?: string;
  style?: string;
  weight?: number;
  variable?: boolean;

  /**
   * Cross-device content hash. Set on imports new enough to participate
   * in replica sync (`partialMD5 + byteSize + filename`). Legacy fonts
   * (created before replica sync) leave this undefined and never publish
   * — re-import to enable cloud sync.
   */
  contentId?: string;
  /**
   * Per-font directory name relative to the `Fonts` base. New imports
   * land at `<bundleDir>/<filename>`; legacy imports keep their flat
   * `<filename>` path with bundleDir undefined.
   */
  bundleDir?: string;
  /** File size in bytes — used by the replica manifest, optional for legacy. */
  byteSize?: number;
  /**
   * On a remote-pulled placeholder, set to true until the binary download
   * lands. The transfer-complete handler clears it via the font store's
   * markAvailable hook.
   */
  unavailable?: boolean;
  /**
   * Reincarnation token — opaque value that revives a tombstoned remote
   * row. Mirrors the dictionary mechanism.
   */
  reincarnation?: string;

  downloadedAt?: number;
  deletedAt?: number;

  blobUrl?: string;
  loaded?: boolean;
  error?: string;
}

export type CustomFontInfo = Partial<CustomFont> &
  Required<Pick<CustomFont, 'path' | 'name' | 'family' | 'style' | 'weight' | 'variable'>>;

export function getFontName(path: string): string {
  const fileName = getFilename(path);
  return fileName.replace(/\.(ttf|otf|woff|woff2)$/i, '');
}

export function getFontId(name: string): string {
  return md5Fingerprint(name);
}

export function getFontFormat(path: string): FontFormat {
  const extension = path.toLowerCase().split('.').pop();
  switch (extension) {
    case 'ttf':
      return 'ttf';
    case 'otf':
      return 'otf';
    case 'woff':
      return 'woff';
    case 'woff2':
      return 'woff2';
    default:
      return 'ttf';
  }
}

export function getMimeType(format: FontFormat): string {
  const types = { ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2' };
  return types[format] || 'font/ttf';
}

export function getCSSFormatString(format: FontFormat): string {
  const formats = { ttf: 'truetype', otf: 'opentype', woff: 'woff', woff2: 'woff2' };
  return formats[format] || 'truetype';
}

export function createFontFamily(name: string): string {
  return name.replace(/\s+/g, ' ').trim();
}

export function createFontCSS(font: CustomFont): string {
  const format = getFontFormat(font.path);
  const cssFormat = getCSSFormatString(format);
  const fontFamily = createFontFamily(font.family || font.name);
  const fontStyle = font.style || 'normal';
  const fontWeight = font.weight || 400;
  const variable = font.variable || false;
  // A variable font leaves its weight to the font's own axis range. Its style
  // is still named when it is not upright: an italic variable file imported
  // next to the roman one of the same family is otherwise a second upright
  // face, and whichever mounts last renders both styles (#8851).
  if (!font.blobUrl) {
    throw new Error(`Blob URL not available for font: ${font.name}`);
  }

  const css = `
    @font-face {
      font-family: "${fontFamily}";
      ${variable && fontStyle === 'normal' ? '' : `font-style: ${fontStyle};`}
      ${variable ? '' : `font-weight: ${fontWeight};`}
      src: url("${font.blobUrl}") format("${cssFormat}");
      font-display: swap;
    }
  `;

  return css;
}

export function createCustomFont(
  path: string,
  options?: Partial<Omit<CustomFont, 'id' | 'path'>>,
): CustomFont {
  const name = options?.name || getFontName(path);
  // Spread options first so replica-sync fields (contentId, bundleDir,
  // byteSize) flow through from the import path. The earlier hand-
  // picked field list silently dropped them, leaving font.contentId
  // undefined → publishFontUpsert short-circuited on `!contentId` →
  // newly imported fonts never published their replica row.
  return {
    ...options,
    id: getFontId(name),
    name,
    path,
  };
}

export const mountCustomFont = (document: Document, font: CustomFont) => {
  // An SVG spine item has no <head> to mount into.
  if (!document.head) return;
  const fontStyleId = `custom-font-${font.id}`;
  const styleElement = document.getElementById(fontStyleId) || document.createElement('style');
  styleElement.id = fontStyleId;
  styleElement.textContent = createFontCSS(font);

  if (!styleElement.parentNode) {
    document.head.appendChild(styleElement);
  }
};
