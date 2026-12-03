export interface VideoMeta {
  videoId: string;
  title: string;
  channel: string;
  url: string;
  currentTime: number;
}

export interface TranscriptItem {
  start: number;
  duration: number;
  text: string;
}

export interface NoteItem {
  id: string;
  timestamp: number;
  text: string;
  screenshotDataUrl?: string;
  createdAt: number;
}

export type ContentRequest =
  | { type: 'GET_VIDEO_META' }
  | { type: 'GET_TRANSCRIPT' }
  | { type: 'CAPTURE_SCREENSHOT'; pause?: boolean }
  | { type: 'SEEK_TO'; seconds: number };

export type ContentResponse =
  | { ok: true; meta: VideoMeta }
  | { ok: true; transcript: TranscriptItem[] }
  | { ok: true; dataUrl: string; timestamp: number }
  | { ok: true }
  | { ok: false; error: string };
