// Older settings and backups may still contain account tokens. Drop these
// fields before they can be merged back into settings or exported in plaintext.
export function discardRetiredSettings(settings: object) {
  for (const key of ['neodb', 'dropbox', 'webSources']) {
    Reflect.deleteProperty(settings, key);
  }
}
