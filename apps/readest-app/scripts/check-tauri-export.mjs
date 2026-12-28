import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Check the output we actually embed. A second reader via the Pages Router
// duplicates most of the reader JS in the native library.
if (existsSync('out/reader/[ids].html')) {
  throw new Error('The Web reader route was bundled into the Tauri export.');
}

for (const page of ['index', 'library', 'reader', 'gdrive-callback', 'onedrive-callback', 'opds', 'player', 'updater']) {
  const html = readFileSync(`out/${page}.html`, 'utf8');
  const scripts = new Set([...html.matchAll(/<script\b[^>]*\bsrc="(\/_next\/[^"?]+\.js)/g)].map(match => match[1]));
  if (!scripts.size) throw new Error(`Missing client scripts for ${page}`);
  let bytes = 0;
  for (const script of scripts) bytes += statSync(join('out', script)).size;
  if (page === 'library' || page === 'reader') {
    console.log(`${page}: ${scripts.size} initial scripts, ${bytes} bytes`);
  }
}
