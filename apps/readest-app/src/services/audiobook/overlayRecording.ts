import type { BookDoc } from '@/libs/document';
import { audioType, hasMediaOverlays, type OverlayRecording } from '@/services/tts/mediaOverlay';
import type { Book, PairedAudiobook } from '@/types/book';
import type { AppService } from '@/types/system';
import { loadOverlayTimeline, matchesAudiobook } from './overlayTimeline';
// On desktop and the web, several local files play in the web view, which on
// most Linux builds has no AAC; the native player still plays them there
// chapter by chapter. An M4A or M4B is taken to hold AAC.
const webViewPlays = (path: string): boolean => {
  const type = audioType(path);
  const codecs = type === 'audio/mp4' ? '; codecs="mp4a.40.2"' : '';
  return new Audio().canPlayType(`${type}${codecs}`) !== '';
};

const loadPairedRecording = async (
  bookDoc: BookDoc,
  { files, chapters, source, narrator }: PairedAudiobook,
): Promise<OverlayRecording | null> => {
  if (source) return null;
  const localTracks = files.length > 1;
  if (localTracks && !files.every((file) => webViewPlays(file.path))) return null;
  const fileStarts = new Map<string, number>();
  let duration = 0;
  for (const file of files) {
    fileStarts.set(file.id, duration);
    duration += file.duration;
  }
  const timeline = await loadOverlayTimeline(bookDoc, [
    ...fileStarts.values(),
    ...chapters.map((chapter) => (fileStarts.get(chapter.fileId) ?? 0) + chapter.start),
  ]);
  if (!timeline || !matchesAudiobook(timeline, duration)) return null;
  return {
    href: files[0]!.path,
    offsets: timeline.offsets,
    ...(localTracks
      ? {
          localTracks: files.map((file) => ({
            path: file.path,
            startOffset: fileStarts.get(file.id)!,
            duration: file.duration,
          })),
        }
      : {}),
    ...(narrator ? { narrator } : {}),
  };
};

export const loadOverlayRecording = async (
  appService: AppService | null,
  _book: Book,
  bookDoc: BookDoc,
  paired?: PairedAudiobook,
): Promise<OverlayRecording | null> => {
  if (!appService || !hasMediaOverlays(bookDoc)) return null;
  return paired ? loadPairedRecording(bookDoc, paired) : null;
};
