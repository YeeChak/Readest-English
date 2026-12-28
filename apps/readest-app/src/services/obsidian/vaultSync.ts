import * as CFI from 'foliate-js/epubcfi.js';
import type { Book, BookNote } from '@/types/book';
import type { AppService } from '@/types/system';
import { buildAnnotationWebUrl } from '@/utils/deeplink';
import { makeSafeFilename } from '@/utils/misc';
import { getCoverFilename } from '@/utils/book';
import {
  createVaultNote,
  matchesVaultBook,
  mergeVaultNote,
  type VaultBook,
  type VaultHighlight,
  type WrittenBlocks,
} from './vaultNote';

/** Per device: which vault note holds the book, and what this device wrote into it. */
interface VaultBookState {
  file: string;
  written: WrittenBlocks;
  saved?: string;
}

const COVERS_DIR = 'covers';
const statePath = (bookHash: string) => `obsidian/${bookHash}.json`;

const readState = async (appService: AppService, bookHash: string): Promise<VaultBookState> => {
  try {
    const raw = await appService.readFile(statePath(bookHash), 'Settings', 'text');
    const saved = raw as string;
    const parsed = JSON.parse(saved) as Partial<VaultBookState>;
    return {
      file: typeof parsed.file === 'string' ? parsed.file : '',
      written: parsed.written ?? {},
      saved,
    };
  } catch {
    return { file: '', written: {} };
  }
};

const isNotePath = (path: unknown): path is string =>
  typeof path === 'string' &&
  /\.md$/i.test(path) &&
  !/^[a-z]:/i.test(path) &&
  path.split(/[\\/]/).every((part) => part && part !== '.' && part !== '..');

const findNote = async (
  appService: AppService,
  folder: string,
  bookHash: string,
  cached: string,
) => {
  const read = async (file: string) => {
    const text = (await appService.readFile(`${folder}/${file}`, 'None', 'text')) as string;
    return matchesVaultBook(text, bookHash) ? { file, text } : null;
  };
  if (isNotePath(cached) && (await appService.exists(`${folder}/${cached}`, 'None'))) {
    const match = await read(cached);
    if (match) return match;
  }
  const files = await appService.readDirectory(folder, 'None', ['md']);
  for (const { path } of files) {
    if (path === cached || !isNotePath(path)) continue;
    const match = await read(path);
    if (match) return match;
  }
  return null;
};

const newNoteFile = async (appService: AppService, folder: string, title: string) => {
  const base = makeSafeFilename(title.replace(/[[\]^|]/g, ''), ' ').trim() || 'Untitled';
  for (let n = 1; ; n++) {
    const file = n === 1 ? `${base}.md` : `${base} ${n}.md`;
    if (!(await appService.exists(`${folder}/${file}`, 'None'))) return file;
  }
};

const copyCover = async (appService: AppService, folder: string, book: Book) => {
  const name = `${book.hash}.png`;
  try {
    if (!(await appService.exists(getCoverFilename(book), 'Books'))) return null;
    await appService.createDir(`${folder}/${COVERS_DIR}`, 'None');
    await appService.copyFile(
      getCoverFilename(book),
      'Books',
      `${folder}/${COVERS_DIR}/${name}`,
      'None',
    );
    return name;
  } catch (error) {
    console.warn('Obsidian: could not copy the cover', error);
    return null;
  }
};

export const toVaultHighlights = (
  bookHash: string,
  notes: BookNote[],
  chapterForNote: (note: BookNote) => string | null,
): VaultHighlight[] =>
  notes
    .filter((note) => note.type === 'annotation' || note.type === 'excerpt')
    .sort((a, b) => CFI.compare(a.cfi, b.cfi))
    .map((note) => ({
      id: note.id,
      text: note.text ?? '',
      note: note.note ?? '',
      color: note.color ?? 'yellow',
      chapter: chapterForNote(note),
      url: buildAnnotationWebUrl({ bookHash, noteId: note.id, cfi: note.cfi }),
      createdAt: note.createdAt,
      deleted: !!note.deletedAt || !note.text,
    }));

/**
 * Write the book's highlights into its note in `folder`, creating the note if
 * needed. Returns how many highlights it added, rewrote or removed.
 */
export const syncBookToVault = async (
  appService: AppService,
  folder: string,
  book: Book,
  progress: [number, number] | undefined,
  highlights: VaultHighlight[],
): Promise<number> => {
  const state = await readState(appService, book.hash);
  const hasActive = highlights.some((h) => !h.deleted);
  if (!state.file && !hasActive) return 0;
  const vaultBook: VaultBook = {
    hash: book.hash,
    title: book.title,
    author: book.author,
    progress: progress?.[1] ? Math.round((progress[0] / progress[1]) * 100) : null,
    cover: null,
  };

  const match = await findNote(appService, folder, book.hash, state.file);
  if (!match && !hasActive) return 0;
  const file = match?.file ?? (await newNoteFile(appService, folder, book.title));
  if (!match) vaultBook.cover = await copyCover(appService, folder, book);
  const existing = match?.text ?? createVaultNote(vaultBook);
  const { text, written, changed } = mergeVaultNote(
    existing,
    vaultBook,
    highlights,
    match ? state.written : {},
  );
  const output = existing.includes('\r\n') ? text.replaceAll('\n', '\r\n') : text;
  if (!match || output !== existing)
    await appService.writeFile(`${folder}/${file}`, 'None', output);
  const next = JSON.stringify({ file, written });
  if (next !== state.saved) {
    await appService.createDir('obsidian', 'Settings');
    await appService.writeFile(statePath(book.hash), 'Settings', next);
  }
  return changed;
};
