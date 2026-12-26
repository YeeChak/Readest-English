// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { parseDeviceLinkDeepLink } from '@/utils/deeplink';

// Ignore old device links when deciding whether to clip an article.
describe('parseDeviceLinkDeepLink', () => {
  it('parses the web link the reader’s Readest card opens', () => {
    expect(parseDeviceLinkDeepLink('https://web.readest.com/link?code=RQGF-WDCF')).toEqual({
      code: 'RQGF-WDCF',
    });
  });

  it('parses the custom-scheme link the web page offers', () => {
    expect(parseDeviceLinkDeepLink('readest://link?code=RQGF-WDCF')).toEqual({
      code: 'RQGF-WDCF',
    });
  });

  it('keeps a link without a code, for the user to type it in', () => {
    expect(parseDeviceLinkDeepLink('https://web.readest.com/link')).toEqual({ code: '' });
  });

  it('rejects other pages and other hosts', () => {
    for (const url of [
      'https://web.readest.com/linked?code=RQGF-WDCF',
      'https://web.readest.com/o/link?code=RQGF-WDCF',
      'https://example.com/link?code=RQGF-WDCF',
      'readest://book/abc123',
      'not a url',
    ]) {
      expect(parseDeviceLinkDeepLink(url)).toBeNull();
    }
  });

  it('only registers supported reader and clip links on iOS', () => {
    const aasa = JSON.parse(
      readFileSync(
        resolve(__dirname, '../../../public/.well-known/apple-app-site-association'),
        'utf8',
      ),
    ) as { applinks: { details: { components: { '/': string }[] }[] } };
    const paths = aasa.applinks.details.flatMap((d) => d.components.map((c) => c['/']));
    expect(paths).toEqual(['/o/*', '/clip*']);
  });
});
