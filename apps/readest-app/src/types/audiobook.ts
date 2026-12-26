export interface AudioTrack {
  index: number;
  startOffset: number;
  duration: number;
  contentUrl: string;
  mimeType: string;
  codec?: string;
  title?: string;
  metadata?: { filename?: string; size?: number };
}
export interface AudioChapter {
  id: number;
  start: number;
  end: number;
  title: string;
}
