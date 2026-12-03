import JSZip from 'jszip';
import type { NoteItem, VideoMeta } from '../types/note';

export function formatTimestamp(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (n: number) => n.toString().padStart(2, '0');
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export function buildTimestampUrl(videoId: string, seconds: number): string {
  return `https://youtu.be/${videoId}?t=${Math.max(0, Math.floor(seconds))}`;
}

export function sanitizeFilename(name: string): string {
  return name
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'youtube-notes';
}

export function buildMarkdown(
  meta: VideoMeta,
  notes: NoteItem[],
  options: { imagePrefix?: string; includeInlineImages?: boolean; summary?: string } = {},
): string {
  const { imagePrefix = 'images/', includeInlineImages = false, summary = '' } = options;
  const lines: string[] = [
    `# ${meta.title}`,
    '',
    `- **Channel**: ${meta.channel}`,
    `- **URL**: ${meta.url}`,
    `- **Exported**: ${new Date().toISOString().slice(0, 10)}`,
    '',
    '---',
    '',
  ];

  if (summary.trim()) {
    lines.push('## AI Summary', '', summary.trim(), '', '---', '');
  }

  notes.forEach((note, idx) => {
    const ts = formatTimestamp(note.timestamp);
    const link = buildTimestampUrl(meta.videoId, note.timestamp);
    lines.push(`### [${ts}](${link})`);
    lines.push('');
    if (note.screenshotDataUrl) {
      if (includeInlineImages) {
        lines.push(`![frame-${idx + 1}](${note.screenshotDataUrl})`);
      } else {
        const filename = `frame-${String(idx + 1).padStart(2, '0')}-${Math.floor(note.timestamp)}s.jpg`;
        lines.push(`![[${imagePrefix}${filename}]]`);
      }
      lines.push('');
    }
    if (note.text.trim()) {
      lines.push(note.text.trim());
      lines.push('');
    }
  });

  return lines.join('\n');
}

export async function downloadObsidianZip(
  meta: VideoMeta,
  notes: NoteItem[],
  summary = '',
): Promise<void> {
  const zip = new JSZip();
  const safeTitle = sanitizeFilename(meta.title);
  const imgFolder = zip.folder('images');

  notes.forEach((note, idx) => {
    if (note.screenshotDataUrl && imgFolder) {
      const base64 = note.screenshotDataUrl.split(',')[1];
      if (base64) {
        const filename = `frame-${String(idx + 1).padStart(2, '0')}-${Math.floor(note.timestamp)}s.jpg`;
        imgFolder.file(filename, base64, { base64: true });
      }
    }
  });

  const md = buildMarkdown(meta, notes, {
    imagePrefix: 'images/',
    includeInlineImages: false,
    summary,
  });
  zip.file(`${safeTitle}.md`, md);

  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeTitle}-obsidian.zip`;
  a.click();
  URL.revokeObjectURL(url);
}
