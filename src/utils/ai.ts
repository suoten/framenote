import type { TranscriptItem, VideoMeta } from '../types/note';
import type { AppSettings } from '../types/settings';
import { formatTimestamp } from './youtube';

export async function summarizeTranscript(
  meta: VideoMeta,
  transcript: TranscriptItem[],
  settings: AppSettings,
): Promise<string> {
  if (!settings.apiKey.trim()) {
    throw new Error('Please set your API Key in Settings first.');
  }
  if (!transcript.length) {
    throw new Error('Transcript is empty. Load the transcript first.');
  }

  // Compress transcript to stay well within context limits (~24k chars)
  const formattedLines = transcript.map((t) => `[${formatTimestamp(t.start)}] ${t.text}`);
  const joined = formattedLines.join('\n').slice(0, 24000);

  const langInstruction =
    settings.summaryLanguage === 'zh'
      ? 'Write the summary in concise Chinese (Simplified).'
      : 'Write the summary in concise English.';

  const baseUrl = settings.apiBaseUrl.replace(/\/+$/, '');
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${settings.apiKey.trim()}`,
    },
    body: JSON.stringify({
      model: settings.model.trim() || 'gpt-4o-mini',
      temperature: 0.3,
      messages: [
        {
          role: 'system',
          content: `You are an expert technical note-taker. ${langInstruction}
Output clean Markdown with:
1. **TL;DR** (2-3 bullet points)
2. **Chapters & Key Takeaways** grouped by topic, each starting with the timestamp like [MM:SS]
3. **Actionable Insights / Tools Mentioned** (if any).`,
        },
        {
          role: 'user',
          content: `Video Title: ${meta.title}\nChannel: ${meta.channel}\n\nTranscript:\n${joined}`,
        },
      ],
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`AI API error (${response.status}): ${errText.slice(0, 160) || response.statusText}`);
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };

  const content = data.choices?.[0]?.message?.content?.trim();
  if (!content) {
    throw new Error('AI returned an empty response.');
  }
  return content;
}
