import type { NoteItem, VideoMeta } from '../types/note';
import type { AppSettings } from '../types/settings';
import { buildTimestampUrl, formatTimestamp } from './youtube';

async function uploadScreenshotIfConfigured(
  dataUrl: string,
  uploadUrl: string,
): Promise<string | null> {
  if (!uploadUrl.trim()) return null;
  const res = await fetch(uploadUrl.trim(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dataUrl }),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { url?: string };
  return data.url || null;
}

function cleanPageId(raw: string): string {
  // Accept full Notion URL or raw 32-char page ID
  const match = raw.match(/[a-f0-9]{32}/i);
  return match ? match[0] : raw.trim();
}

export async function syncToNotion(
  meta: VideoMeta,
  notes: NoteItem[],
  summary: string,
  settings: AppSettings,
): Promise<{ pageUrl: string }> {
  if (!settings.notionToken.trim() || !settings.notionParentPageId.trim()) {
    throw new Error('Please set your Notion Integration Token and Parent Page ID in Settings.');
  }

  const children: Array<Record<string, unknown>> = [
    {
      object: 'block',
      type: 'bookmark',
      bookmark: { url: meta.url },
    },
    {
      object: 'block',
      type: 'paragraph',
      paragraph: {
        rich_text: [
          { type: 'text', text: { content: `Channel: ${meta.channel}` } },
        ],
      },
    },
  ];

  if (summary.trim()) {
    children.push({
      object: 'block',
      type: 'heading_2',
      heading_2: {
        rich_text: [{ type: 'text', text: { content: 'AI Summary' } }],
      },
    });
    // Split summary into chunks <= 1900 chars for Notion block limits
    const chunks = summary.trim().match(/[\s\S]{1,1800}/g) || [];
    for (const chunk of chunks) {
      children.push({
        object: 'block',
        type: 'paragraph',
        paragraph: {
          rich_text: [{ type: 'text', text: { content: chunk } }],
        },
      });
    }
  }

  const ordered = [...notes].sort((a, b) => a.timestamp - b.timestamp);
  if (ordered.length > 0) {
    children.push({
      object: 'block',
      type: 'heading_2',
      heading_2: {
        rich_text: [{ type: 'text', text: { content: 'Timestamped Notes' } }],
      },
    });

    for (const note of ordered) {
      const ts = formatTimestamp(note.timestamp);
      const link = buildTimestampUrl(meta.videoId, note.timestamp);
      children.push({
        object: 'block',
        type: 'heading_3',
        heading_3: {
          rich_text: [
            {
              type: 'text',
              text: { content: `[${ts}]`, link: { url: link } },
            },
          ],
        },
      });

      if (note.screenshotDataUrl && settings.imageUploadUrl.trim()) {
        const hostedUrl = await uploadScreenshotIfConfigured(
          note.screenshotDataUrl,
          settings.imageUploadUrl,
        );
        if (hostedUrl) {
          children.push({
            object: 'block',
            type: 'image',
            image: { type: 'external', external: { url: hostedUrl } },
          });
        }
      }

      if (note.text.trim()) {
        children.push({
          object: 'block',
          type: 'paragraph',
          paragraph: {
            rich_text: [{ type: 'text', text: { content: note.text.trim().slice(0, 1900) } }],
          },
        });
      }
    }
  }

  const response = await fetch('https://api.notion.com/v1/pages', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${settings.notionToken.trim()}`,
      'Content-Type': 'application/json',
      'Notion-Version': '2022-06-28',
    },
    body: JSON.stringify({
      parent: { page_id: cleanPageId(settings.notionParentPageId) },
      properties: {
        title: {
          title: [{ text: { content: meta.title.slice(0, 120) } }],
        },
      },
      children: children.slice(0, 100),
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Notion API error (${response.status}): ${errText.slice(0, 180)}`);
  }

  const created = (await response.json()) as { url?: string };
  return { pageUrl: created.url || 'https://www.notion.so' };
}
