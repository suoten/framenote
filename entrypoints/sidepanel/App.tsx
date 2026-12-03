import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Camera,
  Check,
  Copy,
  Crown,
  Download,
  ExternalLink,
  FileText,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  Sparkles,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import type { ContentRequest, ContentResponse, NoteItem, TranscriptItem, VideoMeta } from '../../src/types/note';
import { DEFAULT_SETTINGS, type AppSettings } from '../../src/types/settings';
import { summarizeTranscript } from '../../src/utils/ai';
import { CHECKOUT_URL, verifyLicenseKey } from '../../src/utils/license';
import { syncToNotion } from '../../src/utils/notion';
import { buildMarkdown, downloadObsidianZip, formatTimestamp } from '../../src/utils/youtube';

async function sendToActiveTab(message: ContentRequest): Promise<ContentResponse> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return { ok: false, error: 'NO_ACTIVE_TAB' };

  const isYouTube = Boolean(tab.url && /^https?:\/\/([^/]+\.)?youtube\.com\//i.test(tab.url));
  if (!isYouTube) {
    return { ok: false, error: 'NOT_YOUTUBE' };
  }

  try {
    return (await chrome.tabs.sendMessage(tab.id, message)) as ContentResponse;
  } catch {
    // Auto-inject content script into already-open YouTube tabs (no F5 refresh needed!)
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['content-scripts/content.js'],
      });
      return (await chrome.tabs.sendMessage(tab.id, message)) as ContentResponse;
    } catch {
      return { ok: false, error: 'NOT_YOUTUBE' };
    }
  }
}

type TabKey = 'notes' | 'transcript' | 'summary' | 'settings';

export default function App() {
  const [meta, setMeta] = useState<VideoMeta | null>(null);
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [transcript, setTranscript] = useState<TranscriptItem[]>([]);
  const [summary, setSummary] = useState<string>('');
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [activeTab, setActiveTab] = useState<TabKey>('notes');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [loadingTranscript, setLoadingTranscript] = useState(false);
  const [generatingSummary, setGeneratingSummary] = useState(false);
  const [syncingNotion, setSyncingNotion] = useState(false);
  const [verifyingLicense, setVerifyingLicense] = useState(false);
  const [copied, setCopied] = useState(false);
  const [previewImage, setPreviewImage] = useState<string | null>(null);

  const storageKey = meta ? `notes:${meta.videoId}` : null;
  const summaryKey = meta ? `summary:${meta.videoId}` : null;

  const flashStatus = (msg: string) => {
    setStatus(msg);
    setTimeout(() => setStatus(''), 2200);
  };

  useEffect(() => {
    chrome.storage.local.get('app:settings').then((res) => {
      if (res['app:settings']) {
        setSettings({ ...DEFAULT_SETTINGS, ...(res['app:settings'] as Partial<AppSettings>) });
      }
    });
  }, []);

  const updateSettings = (patch: Partial<AppSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    chrome.storage.local.set({ 'app:settings': next });
  };

  const applyVideoMeta = useCallback(async (nextMeta: VideoMeta | null) => {
    if (!nextMeta) {
      setMeta(null);
      return;
    }
    setError('');
    setMeta(nextMeta);
    const saved = await chrome.storage.local.get([
      `notes:${nextMeta.videoId}`,
      `summary:${nextMeta.videoId}`,
    ]);
    setNotes((saved[`notes:${nextMeta.videoId}`] as NoteItem[]) || []);
    setSummary((saved[`summary:${nextMeta.videoId}`] as string) || '');
    setTranscript([]);
  }, []);

  const loadVideo = useCallback(async () => {
    setError('');
    const res = await sendToActiveTab({ type: 'GET_VIDEO_META' });
    if (res.ok && 'meta' in res) {
      await applyVideoMeta(res.meta);
    } else if (!res.ok) {
      setMeta(null);
      // Do not show ugly red errors for normal non-YouTube pages
      if (res.error !== 'NOT_YOUTUBE' && res.error !== 'NO_ACTIVE_TAB' && res.error !== 'Open a YouTube video first.') {
        setError(res.error);
      }
    }
  }, [applyVideoMeta]);

  useEffect(() => {
    loadVideo();

    let timer: ReturnType<typeof setTimeout> | undefined;
    const scheduleRefresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        loadVideo();
      }, 120);
    };

    const onActivated = () => scheduleRefresh();
    const onUpdated = (_tabId: number, changeInfo: chrome.tabs.TabChangeInfo) => {
      if (changeInfo.url || changeInfo.status === 'complete') {
        scheduleRefresh();
      }
    };
    const onRuntimeMessage = (msg: { type?: string; meta?: VideoMeta | null }) => {
      if (msg?.type === 'VIDEO_META_UPDATED') {
        applyVideoMeta(msg.meta ?? null);
      }
    };

    chrome.tabs.onActivated.addListener(onActivated);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.runtime.onMessage.addListener(onRuntimeMessage);
    return () => {
      clearTimeout(timer);
      chrome.tabs.onActivated.removeListener(onActivated);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.runtime.onMessage.removeListener(onRuntimeMessage);
    };
  }, [loadVideo, applyVideoMeta]);

  const persistNotes = useCallback(
    (next: NoteItem[]) => {
      setNotes(next);
      if (storageKey) {
        chrome.storage.local.set({ [storageKey]: next });
      }
    },
    [storageKey],
  );

  const handleQuickNote = async () => {
    setError('');
    const res = await sendToActiveTab({ type: 'GET_VIDEO_META' });
    if (res.ok && 'meta' in res) {
      const item: NoteItem = {
        id: crypto.randomUUID(),
        timestamp: res.meta.currentTime,
        text: '',
        createdAt: Date.now(),
      };
      persistNotes([item, ...notes]);
      setActiveTab('notes');
      flashStatus(`Added note at ${formatTimestamp(res.meta.currentTime)}`);
    }
  };

  const handleCapture = useCallback(async () => {
    setError('');
    const res = await sendToActiveTab({
      type: 'CAPTURE_SCREENSHOT',
      pause: settings.autoPauseOnCapture,
    });
    if (res.ok && 'dataUrl' in res) {
      const item: NoteItem = {
        id: crypto.randomUUID(),
        timestamp: res.timestamp,
        text: '',
        screenshotDataUrl: res.dataUrl,
        createdAt: Date.now(),
      };
      setNotes((prev) => {
        const next = [item, ...prev];
        if (storageKey) chrome.storage.local.set({ [storageKey]: next });
        return next;
      });
      setActiveTab('notes');
      flashStatus(`Captured frame at ${formatTimestamp(res.timestamp)}`);
    } else if (!res.ok && res.error !== 'NOT_YOUTUBE') {
      setError(res.error);
    }
  }, [settings.autoPauseOnCapture, storageKey]);

  useEffect(() => {
    const onShortcut = (msg: { type?: string }) => {
      if (msg?.type === 'SHORTCUT_CAPTURE') {
        handleCapture();
      }
    };
    chrome.runtime.onMessage.addListener(onShortcut);
    return () => chrome.runtime.onMessage.removeListener(onShortcut);
  }, [handleCapture]);

  const handleLoadTranscript = async (): Promise<TranscriptItem[]> => {
    setError('');
    setLoadingTranscript(true);
    const res = await sendToActiveTab({ type: 'GET_TRANSCRIPT' });
    setLoadingTranscript(false);
    if (res.ok && 'transcript' in res) {
      setTranscript(res.transcript);
      return res.transcript;
    }
    if (!res.ok) setError(res.error);
    return [];
  };

  const handleGenerateSummary = async () => {
    if (!meta) return;
    if (!settings.isPro) {
      setError('AI Summary is a Pro feature. Activate your license in Settings.');
      setActiveTab('settings');
      return;
    }
    if (!settings.apiKey.trim()) {
      setError('Please enter your OpenAI-compatible API Key in Settings first.');
      setActiveTab('settings');
      return;
    }
    setError('');
    setGeneratingSummary(true);
    try {
      const lines = transcript.length ? transcript : await handleLoadTranscript();
      if (!lines.length) {
        setGeneratingSummary(false);
        return;
      }
      const result = await summarizeTranscript(meta, lines, settings);
      setSummary(result);
      if (summaryKey) {
        chrome.storage.local.set({ [summaryKey]: result });
      }
      flashStatus('AI summary generated!');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setGeneratingSummary(false);
    }
  };

  const handleVerifyLicense = async () => {
    setError('');
    setVerifyingLicense(true);
    const res = await verifyLicenseKey(settings.licenseKey);
    setVerifyingLicense(false);
    if (res.valid) {
      updateSettings({ isPro: true });
      flashStatus(res.message);
    } else {
      updateSettings({ isPro: false });
      setError(res.message);
    }
  };

  const handleSeek = async (seconds: number) => {
    await sendToActiveTab({ type: 'SEEK_TO', seconds });
  };

  const handleAddQuote = (item: TranscriptItem) => {
    const note: NoteItem = {
      id: crypto.randomUUID(),
      timestamp: item.start,
      text: `> ${item.text}`,
      createdAt: Date.now(),
    };
    persistNotes([note, ...notes]);
    flashStatus(`Added quote at ${formatTimestamp(item.start)}`);
  };

  const handleUpdateNoteText = (id: string, text: string) => {
    persistNotes(notes.map((n) => (n.id === id ? { ...n, text } : n)));
  };

  const handleDeleteNote = (id: string) => {
    persistNotes(notes.filter((n) => n.id !== id));
  };

  const handleCopyMarkdown = async () => {
    if (!meta) return;
    const ordered = [...notes].sort((a, b) => a.timestamp - b.timestamp);
    const md = buildMarkdown(meta, ordered, { includeInlineImages: false, summary });
    await navigator.clipboard.writeText(md);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleDownloadZip = async () => {
    if (!meta) return;
    if (!settings.isPro) {
      setError('Obsidian Zip export (with images) is a Pro feature. Activate in Settings.');
      setActiveTab('settings');
      return;
    }
    const ordered = [...notes].sort((a, b) => a.timestamp - b.timestamp);
    await downloadObsidianZip(meta, ordered, summary);
  };

  const handleSyncNotion = async () => {
    if (!meta) return;
    if (!settings.isPro) {
      setError('Notion Sync is a Pro feature. Activate your license in Settings.');
      setActiveTab('settings');
      return;
    }
    setError('');
    setSyncingNotion(true);
    try {
      const { pageUrl } = await syncToNotion(meta, notes, summary, settings);
      flashStatus('Synced to Notion!');
      window.open(pageUrl, '_blank');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSyncingNotion(false);
    }
  };

  const filteredTranscript = useMemo(() => {
    if (!search.trim()) return transcript;
    const q = search.toLowerCase();
    return transcript.filter((t) => t.text.toLowerCase().includes(q));
  }, [transcript, search]);

  return (
    <div className="flex h-screen flex-col bg-slate-950 text-slate-100">
      {/* Header */}
      <header className="border-b border-slate-800 px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Video className="h-4 w-4 shrink-0 text-indigo-400" />
            <span className="text-sm font-semibold tracking-tight truncate">FrameNote</span>
            {settings.isPro && (
              <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                <Crown className="h-2.5 w-2.5" /> PRO
              </span>
            )}
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={loadVideo}
              title="Refresh current YouTube video"
              className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => setActiveTab(activeTab === 'settings' ? 'notes' : 'settings')}
              title="Settings & License"
              className={`rounded-md p-1.5 hover:bg-slate-800 ${
                activeTab === 'settings' ? 'bg-slate-800 text-indigo-300' : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <Settings className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {meta ? (
          <div className="mt-2">
            <p className="text-xs font-medium text-slate-200 line-clamp-2">{meta.title}</p>
            <p className="text-[11px] text-slate-400 mt-0.5">{meta.channel}</p>
          </div>
        ) : (
          <p className="mt-2 text-xs text-slate-400">Open a YouTube video to start taking notes.</p>
        )}

        {/* Primary Action */}
        <div className="mt-2.5 flex gap-1.5">
          <button
            onClick={handleCapture}
            disabled={!meta}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-40"
          >
            <Camera className="h-3.5 w-3.5" />
            Capture Frame
          </button>
          <button
            onClick={handleQuickNote}
            disabled={!meta}
            title="Add Timestamped Note"
            className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={handleCopyMarkdown}
            disabled={!meta || (notes.length === 0 && !summary)}
            title="Copy Markdown"
            className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-40"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
          </button>
          <button
            onClick={handleDownloadZip}
            disabled={!meta || (notes.length === 0 && !summary)}
            title={settings.isPro ? 'Export Obsidian Zip (Markdown + Images)' : 'Pro: Export Obsidian Zip'}
            className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-40"
          >
            {settings.isPro ? <Download className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5 text-amber-400" />}
          </button>
          <button
            onClick={handleSyncNotion}
            disabled={!meta || syncingNotion || (notes.length === 0 && !summary)}
            title={settings.isPro ? 'Sync to Notion' : 'Pro: Sync to Notion'}
            className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-40"
          >
            <Send className={`h-3.5 w-3.5 ${syncingNotion ? 'animate-pulse text-indigo-400' : ''}`} />
          </button>
        </div>

        {status && <p className="mt-1.5 text-[11px] text-emerald-400">{status}</p>}
        {error && <p className="mt-1.5 text-[11px] text-rose-400">{error}</p>}
      </header>

      {/* Tabs */}
      <div className="flex border-b border-slate-800 text-xs">
        <button
          onClick={() => setActiveTab('notes')}
          className={`flex-1 py-2 font-medium transition ${
            activeTab === 'notes'
              ? 'border-b-2 border-indigo-500 text-indigo-300'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Notes ({notes.length})
        </button>
        <button
          onClick={() => {
            setActiveTab('transcript');
            if (meta && transcript.length === 0 && !loadingTranscript) {
              handleLoadTranscript();
            }
          }}
          className={`flex-1 py-2 font-medium transition ${
            activeTab === 'transcript'
              ? 'border-b-2 border-indigo-500 text-indigo-300'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Transcript
        </button>
        <button
          onClick={() => setActiveTab('summary')}
          className={`flex flex-1 items-center justify-center gap-1 py-2 font-medium transition ${
            activeTab === 'summary'
              ? 'border-b-2 border-indigo-500 text-indigo-300'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Sparkles className="h-3 w-3 text-amber-400" />
          AI
        </button>
      </div>

      {/* Content */}
      <main className="flex-1 overflow-y-auto p-3">
        {activeTab === 'notes' &&
          (notes.length === 0 ? (
            <div className="mt-12 text-center text-xs text-slate-500">
              <FileText className="mx-auto mb-2 h-6 w-6 opacity-50" />
              Click <span className="text-slate-300">Capture Frame</span> to grab a timestamped screenshot,
              or switch to <span className="text-slate-300">Transcript</span> to quote subtitles.
            </div>
          ) : (
            <div className="space-y-3">
              {notes.map((note) => (
                <div key={note.id} className="rounded-lg border border-slate-800 bg-slate-900/70 p-2.5">
                  <div className="mb-2 flex items-center justify-between">
                    <button
                      onClick={() => handleSeek(note.timestamp)}
                      className="rounded bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[11px] text-indigo-300 hover:bg-indigo-500/30"
                    >
                      {formatTimestamp(note.timestamp)}
                    </button>
                    <button
                      onClick={() => handleDeleteNote(note.id)}
                      className="text-slate-500 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {note.screenshotDataUrl && (
                    <img
                      src={note.screenshotDataUrl}
                      alt={`Frame at ${formatTimestamp(note.timestamp)}`}
                      onClick={() => setPreviewImage(note.screenshotDataUrl!)}
                      title="Click to enlarge"
                      className="mb-2 w-full cursor-zoom-in rounded border border-slate-800 object-cover hover:border-indigo-500/60"
                    />
                  )}

                  <textarea
                    value={note.text}
                    onChange={(e) => handleUpdateNoteText(note.id, e.target.value)}
                    placeholder="Add your note..."
                    rows={2}
                    className="w-full resize-none rounded bg-slate-950/80 p-2 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                </div>
              ))}
            </div>
          ))}

        {activeTab === 'transcript' && (
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search transcript..."
                  className="w-full rounded-lg border border-slate-800 bg-slate-900 py-1.5 pl-8 pr-2.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>
              <button
                onClick={handleLoadTranscript}
                disabled={!meta || loadingTranscript}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-40"
              >
                {loadingTranscript ? '...' : 'Reload'}
              </button>
            </div>

            {loadingTranscript ? (
              <p className="py-8 text-center text-xs text-slate-400">Loading transcript...</p>
            ) : filteredTranscript.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500">No transcript lines found.</p>
            ) : (
              <div className="space-y-1.5">
                {filteredTranscript.map((item, i) => (
                  <div
                    key={`${item.start}-${i}`}
                    className="group flex items-start gap-2 rounded-md p-1.5 hover:bg-slate-900"
                  >
                    <button
                      onClick={() => handleSeek(item.start)}
                      className="mt-0.5 shrink-0 font-mono text-[11px] text-indigo-400 hover:underline"
                    >
                      {formatTimestamp(item.start)}
                    </button>
                    <p className="flex-1 text-xs leading-relaxed text-slate-300">{item.text}</p>
                    <button
                      onClick={() => handleAddQuote(item)}
                      title="Add to Notes"
                      className="shrink-0 rounded p-1 text-slate-500 opacity-0 hover:bg-slate-800 hover:text-indigo-300 group-hover:opacity-100"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === 'summary' && (
          <div className="space-y-3">
            <button
              onClick={handleGenerateSummary}
              disabled={!meta || generatingSummary}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-amber-500/90 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-40"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {generatingSummary
                ? 'Generating Chapter Summary...'
                : settings.isPro
                  ? 'Generate AI Chapter Summary (BYOK)'
                  : 'Unlock AI Summary (Pro)'}
            </button>

            {summary ? (
              <textarea
                value={summary}
                onChange={(e) => {
                  setSummary(e.target.value);
                  if (summaryKey) chrome.storage.local.set({ [summaryKey]: e.target.value });
                }}
                rows={18}
                className="w-full rounded-lg border border-slate-800 bg-slate-900/70 p-2.5 font-mono text-xs leading-relaxed text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            ) : (
              <p className="py-8 text-center text-xs text-slate-500">
                Generates a structured TL;DR + timestamped chapters using your own API key. Included automatically when you export Markdown or Obsidian Zip.
              </p>
            )}
          </div>
        )}

        {activeTab === 'settings' && (
          <div className="space-y-4 text-xs">
            {/* Pro License */}
            <section className="rounded-lg border border-slate-800 bg-slate-900/60 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-semibold text-slate-200">
                  <Crown className="h-3.5 w-3.5 text-amber-400" />
                  FrameNote Pro License
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                    settings.isPro ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {settings.isPro ? 'Active' : 'Free Plan'}
                </span>
              </div>
              <input
                value={settings.licenseKey}
                onChange={(e) => updateSettings({ licenseKey: e.target.value })}
                placeholder="Paste Lemon Squeezy / Gumroad key"
                className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
              <button
                onClick={handleVerifyLicense}
                disabled={verifyingLicense}
                className="w-full rounded-lg bg-indigo-600 py-1.5 font-medium text-white hover:bg-indigo-500 disabled:opacity-40"
              >
                {verifyingLicense ? 'Verifying...' : 'Activate License'}
              </button>
              <p className="text-[11px] text-slate-500">
                Dev test key: <code className="text-slate-300">FRAMENOTE-DEV-PRO</code>
              </p>
              {!settings.isPro && (
                <a
                  href={CHECKOUT_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-lg bg-amber-500/90 py-1.5 font-semibold text-slate-950 hover:bg-amber-400"
                >
                  <Crown className="h-3.5 w-3.5" />
                  Get Pro — $19 One-Time (No Subscription)
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </section>

            {/* Capture Preferences */}
            <section className="rounded-lg border border-slate-800 bg-slate-900/60 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-semibold text-slate-200">Auto-Pause on Capture</p>
                  <p className="text-[11px] text-slate-400">Pause video automatically when capturing a frame</p>
                </div>
                <input
                  type="checkbox"
                  checked={settings.autoPauseOnCapture}
                  onChange={(e) => updateSettings({ autoPauseOnCapture: e.target.checked })}
                  className="h-4 w-4 accent-indigo-500"
                />
              </div>
              <p className="text-[11px] text-slate-500">
                Shortcut: <kbd className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-300">Alt+Shift+S</kbd> to capture frame anytime.
              </p>
            </section>

            {/* BYOK AI Settings */}
            <section className="rounded-lg border border-slate-800 bg-slate-900/60 p-3 space-y-2.5">
              <span className="flex items-center gap-1.5 font-semibold text-slate-200">
                <KeyRound className="h-3.5 w-3.5 text-indigo-400" />
                BYOK AI Settings (OpenAI-Compatible)
              </span>

              <div>
                <label className="mb-1 block text-[11px] text-slate-400">API Base URL</label>
                <input
                  value={settings.apiBaseUrl}
                  onChange={(e) => updateSettings({ apiBaseUrl: e.target.value })}
                  placeholder="https://api.openai.com/v1"
                  className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-slate-400">API Key (stored locally)</label>
                <input
                  type="password"
                  value={settings.apiKey}
                  onChange={(e) => updateSettings({ apiKey: e.target.value })}
                  placeholder="sk-..."
                  className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Model</label>
                  <input
                    value={settings.model}
                    onChange={(e) => updateSettings({ model: e.target.value })}
                    placeholder="gpt-4o-mini"
                    className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Summary Lang</label>
                  <select
                    value={settings.summaryLanguage}
                    onChange={(e) => updateSettings({ summaryLanguage: e.target.value as 'en' | 'zh' })}
                    className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  >
                    <option value="en">English</option>
                    <option value="zh">中文</option>
                  </select>
                </div>
              </div>
            </section>

            {/* Notion Sync Settings */}
            <section className="rounded-lg border border-slate-800 bg-slate-900/60 p-3 space-y-2.5">
              <span className="flex items-center gap-1.5 font-semibold text-slate-200">
                <Send className="h-3.5 w-3.5 text-indigo-400" />
                Notion Sync Settings
              </span>

              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Notion Integration Token</label>
                <input
                  type="password"
                  value={settings.notionToken}
                  onChange={(e) => updateSettings({ notionToken: e.target.value })}
                  placeholder="ntn_... or secret_..."
                  className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Parent Page ID or URL</label>
                <input
                  value={settings.notionParentPageId}
                  onChange={(e) => updateSettings({ notionParentPageId: e.target.value })}
                  placeholder="Paste Notion page URL or 32-char ID"
                  className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-slate-400">
                  Image Upload Worker URL (optional, for screenshots)
                </label>
                <input
                  value={settings.imageUploadUrl}
                  onChange={(e) => updateSettings({ imageUploadUrl: e.target.value })}
                  placeholder="https://framenote-image-host.xxx.workers.dev"
                  className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>
            </section>
          </div>
        )}
      </main>

      {/* Fullscreen Screenshot Preview Modal */}
      {previewImage && (
        <div
          onClick={() => setPreviewImage(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-3"
        >
          <button
            onClick={() => setPreviewImage(null)}
            className="absolute right-3 top-3 rounded-full bg-slate-800/90 p-1.5 text-slate-200 hover:bg-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
          <img
            src={previewImage}
            alt="Screenshot preview"
            className="max-h-full max-w-full rounded-lg border border-slate-700 shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}
