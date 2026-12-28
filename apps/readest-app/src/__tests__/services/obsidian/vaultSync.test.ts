// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { syncBookToVault, toVaultHighlights } from '@/services/obsidian/vaultSync';
import type { VaultHighlight } from '@/services/obsidian/vaultNote';
import type { Book, BookNote } from '@/types/book';
import type { AppService } from '@/types/system';

const FOLDER = '/vault/Readest';
const book = { hash: 'h1', title: 'Dune', author: 'Frank Herbert' } as Book;

const highlight = (id: string, patch: Partial<VaultHighlight> = {}): VaultHighlight => ({
  id,
  text: `${id} text`,
  note: '',
  color: 'yellow',
  chapter: null,
  url: `https://example.com/${id}`,
  createdAt: 0,
  deleted: false,
  ...patch,
});

const memoryAppService = () => {
  const files = new Map<string, string>();
  const key = (path: string, base: string) => `${base}:${path}`;
  return {
    exists: async (path: string, base: string) => files.has(key(path, base)),
    readFile: async (path: string, base: string) => {
      const text = files.get(key(path, base));
      if (text === undefined) throw new Error(`missing ${path}`);
      return text;
    },
    writeFile: async (path: string, base: string, text: string) => {
      files.set(key(path, base), text);
    },
    readDirectory: async (folder: string) => {
      const prefix = key(`${folder}/`, 'None');
      return [...files.keys()]
        .filter((path) => path.startsWith(prefix))
        .map((path) => ({ path: path.slice(prefix.length) }));
    },
    createDir: async () => {},
    copyFile: async () => {},
  } as unknown as AppService;
};

describe('syncBookToVault', () => {
  it('reports how many highlights it changed in the vault', async () => {
    const appService = memoryAppService();

    expect(
      await syncBookToVault(appService, FOLDER, book, undefined, [
        highlight('a1'),
        highlight('a2'),
      ]),
    ).toBe(2);
    expect(
      await syncBookToVault(appService, FOLDER, book, undefined, [
        highlight('a1'),
        highlight('a2'),
      ]),
    ).toBe(0);
  });

  it('rediscovers a renamed note without modifying the file now at its former path', async () => {
    const app = memoryAppService();
    await syncBookToVault(app, FOLDER, book, [1, 2], [highlight('a')]);
    const original = `${FOLDER}/Dune.md`;
    const moved = `${FOLDER}/Renamed.md`;
    const before = (await app.readFile(original, 'None', 'text')) as string;
    const unrelated = '---\nprogress: 7\nreadest_book_id: other\n---\nreadest_book_id: h1\n';
    const renamed = before
      .replace('readest_book_id: h1', '"readest_book_id": "h1"')
      .replaceAll('\n', '\r\n');
    await app.writeFile(moved, 'None', renamed);
    await app.writeFile(original, 'None', unrelated);
    await syncBookToVault(app, FOLDER, book, [3, 4], [highlight('a'), highlight('b')]);
    expect(await app.readFile(original, 'None', 'text')).toBe(unrelated);
    const updated = (await app.readFile(moved, 'None', 'text')) as string;
    expect(updated).toContain('progress: 75\r\n');
    expect(updated).toContain('^rd-b');
    expect(updated.match(/\^rd-a/g)).toHaveLength(1);
  });

  it.each([
    '# Example\nreadest_book_id: h1\n',
    '---\n---\nreadest_book_id: h1\n---\n',
    '---\nreadest_book_id: h1\nreadest_book_id: another\n---\n',
  ])('does not adopt a note without an unambiguous book property (%#)', async (userNote) => {
    const app = memoryAppService();
    const path = `${FOLDER}/Dune.md`;
    await app.writeFile(path, 'None', userNote);
    await syncBookToVault(app, FOLDER, book, undefined, [highlight('a')]);
    expect(await app.readFile(path, 'None', 'text')).toBe(userNote);
    expect(await app.readFile(`${FOLDER}/Dune 2.md`, 'None', 'text')).toContain('^rd-a');
  });

  it('ignores stale paths outside the vault and writes nothing on an unchanged sync', async () => {
    const app = memoryAppService();
    await app.writeFile('obsidian/h1.json', 'Settings', JSON.stringify({ file: '../other.md' }));
    const outside = `${FOLDER}/../other.md`;
    const unrelated = '---\nreadest_book_id: h1\n---\n';
    await app.writeFile(outside, 'None', unrelated);
    await syncBookToVault(app, FOLDER, book, undefined, [highlight('a')]);
    expect(await app.readFile(outside, 'None', 'text')).toBe(unrelated);
    const write = vi.spyOn(app, 'writeFile');
    expect(await syncBookToVault(app, FOLDER, book, undefined, [highlight('a')])).toBe(0);
    expect(write).not.toHaveBeenCalled();
  });

  it('reports nothing for a book with no highlights', async () => {
    expect(await syncBookToVault(memoryAppService(), FOLDER, book, undefined, [])).toBe(0);
  });
});

describe('toVaultHighlights', () => {
  it('carries when each highlight was made', () => {
    const createdAt = new Date(2026, 10, 4, 9, 15).getTime();
    const note = {
      id: 'n1',
      type: 'annotation',
      cfi: 'epubcfi(/6/4!/4/2,/1:0,/1:5)',
      text: 'quoted',
      note: '',
      createdAt,
      updatedAt: createdAt,
    } as BookNote;
    expect(toVaultHighlights('h1', [note], () => null)[0]!.createdAt).toBe(createdAt);
  });
});
