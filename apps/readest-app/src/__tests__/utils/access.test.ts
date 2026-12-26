import { expect, test } from 'vitest';
import * as access from '@/utils/access';

test('local features need no session or purchased entitlement', () => {
  expect(access.isLocalFirstEdition()).toBe(true);
  expect(access.isSelfHosted()).toBe(true);
  expect(access.isCustomTranslatorAllowed()).toBe(true);
  expect(access.isCustomTTSAllowed()).toBe(true);
  expect(access.isCloudSyncAllowed()).toBe(true);
  expect(access.isTTSCacheAllowed()).toBe(true);
  expect(access.isAnkiAllowed()).toBe(true);
  expect(access.isNearbyPairingAllowed()).toBe(true);
  expect(access.isCustomizationAllowed()).toBe(true);
});
