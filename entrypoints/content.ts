import type { ContentRequest, ContentResponse, TranscriptItem, VideoMeta } from '../src/types/note';

function getVideoId(): string | null {
  const url = new URL(window.location.href);
  if (url.pathname === '/watch') {
    return url.searchParams.get('v');
  }
  const shortsMatch = url.pathname.match(/^\/shorts\/([a-zA-Z0-9_-]+)/);
  return shortsMatch ? shortsMatch[1] : null;
}

function getVideoMeta(): VideoMeta | null {
  const videoId = getVideoId();
  if (!videoId) return null;

  const video = document.querySelector<HTMLVideoElement>('video');
  const titleEl =
    document.querySelector<HTMLElement>('h1.ytd-watch-metadata yt-formatted-string') ||
    document.querySelector<HTMLElement>('h1.title');
  const channelEl =
    document.querySelector<HTMLElement>('ytd-channel-name a') ||
    document.querySelector<HTMLElement>('#owner #channel-name a');

  return {
    videoId,
    title: titleEl?.textContent?.trim() || document.title.replace(/ - YouTube$/, ''),
    channel: channelEl?.textContent?.trim() || 'Unknown Channel',
    url: `https://www.youtube.com/watch?v=${videoId}`,
    currentTime: video ? video.currentTime : 0,
  };
}

function captureVideoFrame(pause = false): { dataUrl: string; timestamp: number } {
  const video = document.querySelector<HTMLVideoElement>('video');
  if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
    throw new Error('No active YouTube video found.');
  }

  if (pause && !video.paused) {
    video.pause();
  }

  const maxWidth = 1280;
  const scale = video.videoWidth > maxWidth ? maxWidth / video.videoWidth : 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Failed to initialize canvas context.');

  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
  return { dataUrl, timestamp: video.currentTime };
}

async function fetchTranscript(): Promise<TranscriptItem[]> {
  const videoId = getVideoId();
  if (!videoId) throw new Error('Not on a YouTube video page.');

  // Fetch watch HTML to reliably obtain captionTracks even after SPA navigation
  const html = await fetch(`https://www.youtube.com/watch?v=${videoId}`, {
    credentials: 'include',
  }).then((r) => r.text());

  const marker = '"captionTracks":';
  const startIdx = html.indexOf(marker);
  if (startIdx === -1) {
    throw new Error('No captions/subtitles available for this video.');
  }

  const arrayStart = html.indexOf('[', startIdx);
  let depth = 0;
  let arrayEnd = -1;
  for (let i = arrayStart; i < html.length; i++) {
    if (html[i] === '[') depth++;
    else if (html[i] === ']') {
      depth--;
      if (depth === 0) {
        arrayEnd = i + 1;
        break;
      }
    }
  }
  if (arrayEnd === -1) throw new Error('Failed to parse caption tracks.');

  const tracks = JSON.parse(html.slice(arrayStart, arrayEnd)) as Array<{
    baseUrl: string;
    languageCode: string;
    kind?: string;
  }>;

  if (!tracks.length) throw new Error('Caption tracks list is empty.');

  // Prefer English manual captions, then English auto, then first available
  const preferred =
    tracks.find((t) => t.languageCode.startsWith('en') && t.kind !== 'asr') ||
    tracks.find((t) => t.languageCode.startsWith('en')) ||
    tracks[0];

  const jsonUrl = `${preferred.baseUrl}&fmt=json3`;
  const data = (await fetch(jsonUrl).then((r) => r.json())) as {
    events?: Array<{
      tStartMs?: number;
      dDurationMs?: number;
      segs?: Array<{ utf8?: string }>;
    }>;
  };

  const items: TranscriptItem[] = [];
  for (const ev of data.events || []) {
    if (!ev.segs || typeof ev.tStartMs !== 'number') continue;
    const text = ev.segs
      .map((s) => s.utf8 || '')
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
    if (!text) continue;
    items.push({
      start: ev.tStartMs / 1000,
      duration: (ev.dDurationMs || 0) / 1000,
      text,
    });
  }

  return items;
}

export default defineContentScript({
  matches: ['*://*.youtube.com/*'],
  main() {
    let lastKey = '';
    let titleObserver: MutationObserver | null = null;

    const cleanup = () => {
      titleObserver?.disconnect();
      window.removeEventListener('yt-navigate-finish', scheduleCheck);
      document.removeEventListener('yt-navigate-finish', scheduleCheck);
      window.removeEventListener('popstate', scheduleCheck);
    };

    const pushMetaIfChanged = () => {
      if (!chrome.runtime?.id) {
        cleanup();
        return;
      }
      const meta = getVideoMeta();
      const key = meta ? `${meta.videoId}|${meta.title}|${meta.channel}` : 'NONE';
      if (key === lastKey) return;
      lastKey = key;
      try {
        chrome.runtime.sendMessage({ type: 'VIDEO_META_UPDATED', meta }).catch(() => {
          // Side panel may be closed
        });
      } catch {
        cleanup();
      }
    };

    const scheduleCheck = () => {
      pushMetaIfChanged();
      setTimeout(pushMetaIfChanged, 400);
      setTimeout(pushMetaIfChanged, 1200);
    };

    // YouTube updates <title> as soon as the new video metadata finishes loading
    const titleEl = document.querySelector('title');
    if (titleEl) {
      titleObserver = new MutationObserver(scheduleCheck);
      titleObserver.observe(titleEl, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    }

    window.addEventListener('yt-navigate-finish', scheduleCheck);
    document.addEventListener('yt-navigate-finish', scheduleCheck);
    window.addEventListener('popstate', scheduleCheck);

    chrome.runtime.onMessage.addListener(
      (message: ContentRequest, _sender, sendResponse: (res: ContentResponse) => void) => {
        if (message.type === 'GET_VIDEO_META') {
          const meta = getVideoMeta();
          sendResponse(meta ? { ok: true, meta } : { ok: false, error: 'Open a YouTube video first.' });
          return false;
        }

        if (message.type === 'CAPTURE_SCREENSHOT') {
          try {
            const result = captureVideoFrame(Boolean(message.pause));
            sendResponse({ ok: true, ...result });
          } catch (err) {
            sendResponse({ ok: false, error: (err as Error).message });
          }
          return false;
        }

        if (message.type === 'SEEK_TO') {
          const video = document.querySelector<HTMLVideoElement>('video');
          if (video) {
            video.currentTime = message.seconds;
            sendResponse({ ok: true });
          } else {
            sendResponse({ ok: false, error: 'Video element not found.' });
          }
          return false;
        }

        if (message.type === 'GET_TRANSCRIPT') {
          fetchTranscript()
            .then((transcript) => sendResponse({ ok: true, transcript }))
            .catch((err) => sendResponse({ ok: false, error: (err as Error).message }));
          return true; // keep channel open for async response
        }

        return false;
      },
    );
  },
});
