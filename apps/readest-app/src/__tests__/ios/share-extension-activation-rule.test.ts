// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

/**
 * Regression guard: sharing a `.txt` file to Readest on iOS got stuck.
 *
 * We assert on `project.yml` only. It is the xcodegen source of truth: Tauri's
 * iOS CLI runs `xcodegen` at build time, which regenerates each target's
 * `Info.plist` from this file. The committed `ShareExtension/Info.plist` is a
 * generated artifact (marked `skip-worktree`) and must not be relied on.
 */

// `NSExtensionActivationSupportsText` is legitimately named in a `#` comment
// warning contributors not to re-add it. Strip comments so the check targets
// active config only.
const stripYamlComments = (text: string): string => text.replace(/#.*$/gm, '');

const projectYml = stripYamlComments(
  readFileSync(resolve(process.cwd(), 'src-tauri/gen/apple/project.yml'), 'utf-8'),
);

// The rule is an NSPredicate string; collapse whitespace so clause checks
// don't depend on how the YAML folds it.
const activationRule = (() => {
  const match = projectYml.match(/NSExtensionActivationRule:\s*>-\n((?:\s{16,}.*\n)+)/);
  return match ? match[1]!.replace(/\s+/g, ' ').trim() : '';
})();

describe('iOS Share Extension activation rule (txt share stuck)', () => {
  it('does not enable NSExtensionActivationSupportsText (would capture .txt files)', () => {
    expect(projectYml).not.toContain('NSExtensionActivationSupportsText');
  });

  it('accepts shared plain text only when it is not a file (#6747)', () => {
    // A .txt shared from Files carries public.plain-text AND public.file-url;
    // text shared from an app (selection, AI reply) carries public.plain-text
    // alone. Checked on the iOS 26.3 simulator.
    expect(activationRule).toContain(
      '(ANY $att.registeredTypeIdentifiers UTI-CONFORMS-TO "public.plain-text" AND NOT ANY $att.registeredTypeIdentifiers UTI-CONFORMS-TO "public.file-url")',
    );
  });

  it('does not request URLs or Safari page data', () => {
    expect(activationRule).not.toContain('"public.url"');
    expect(projectYml).not.toContain('NSExtensionJavaScriptPreprocessingFile');
  });
});
