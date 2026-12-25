import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import {
  ArrowUp,
  Check,
  CheckCircle2,
  Clipboard,
  Copy,
  CornerUpLeft,
  Download,
  FileDown,
  FileText,
  FolderArchive,
  FolderSearch,
  History,
  Mic,
  Paperclip,
  Pause,
  Play,
  Search,
  Smile,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  EMOJIS,
  INLINE_FILE_MAX_BYTES,
  type ChatMessage,
  type ChatWallpaper,
  type ClipboardSnippet,
  type HistoryRequestPending,
  type IncomingFileOffer,
  type ReceiveStorageMode,
  type ReplyTarget,
  type TransferProgress,
} from '../types';
import { bundleFilesToZip, getPreferredStorageMode } from '../fileTransfer';
import { buildReplyPreview, formatBytes, formatDuration, formatTime } from '../utils';

const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '🙏', '🔥'];

function storageModeHint(mode: ReceiveStorageMode): string {
  if (mode === 'direct') return 'Saves directly to a folder you choose';
  if (mode === 'opfs') return 'Streams to temporary device storage, then saves';
  return 'Uses browser memory (private mode)';
}

function storageModeTag(mode: ReceiveStorageMode): string {
  if (mode === 'direct') return 'Direct';
  if (mode === 'opfs') return 'Disk';
  return 'Memory';
}

interface ChatViewProps {
  threadId: string;
  threadLabel: string;
  isDm: boolean;
  peerOnline: boolean;
  myId: string;
  messages: ChatMessage[];
  typingNames: string[];
  transfers: TransferProgress[];
  incomingOffers: IncomingFileOffer[];
  clipboardSnippets?: ClipboardSnippet[];
  peerCount?: number;
  incomingHistoryRequests?: HistoryRequestPending[];
  historyRequested?: boolean;
  historyReceivedFrom?: string | null;
  previewVoice: boolean;
  previewAttachment: boolean;
  chatWallpaper?: ChatWallpaper;
  compact?: boolean;
  onSendText: (thread: string, text: string, replyTo?: ReplyTarget | null) => void;
  onSendTyping: (thread: string, isTyping: boolean) => void;
  onSendFile: (thread: string, file: File, overrideName?: string) => Promise<void>;
  onReactMessage?: (thread: string, msgId: string, emoji: string) => void;
  onShareClipboard?: (text: string) => void;
  onRequestHistory?: () => void;
  onApproveHistory?: (requestId: string) => void;
  onDismissHistory?: (requestId: string) => void;
  onAcceptFileOffer: (key: string) => Promise<void>;
  onDeclineFileOffer: (key: string) => void;
  onCancelTransfer: (id: string) => void;
  onPauseTransfer: (id: string) => void;
  onResumeTransfer: (id: string) => void;
  onReselectResumeFile: (id: string, file: File) => void;
  onReleaseFile: (thread: string, messageId: string) => void;
  registerUrl: (url: string) => string;
  onZoomImage: (url: string, name: string) => void;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

interface PendingAttachment {
  file: File;
  url: string;
  textPreview?: string;
}

interface PendingVoice {
  file: File;
  url: string;
  duration: number;
}

export function ChatView({
  threadId,
  threadLabel,
  isDm,
  peerOnline,
  myId,
  messages,
  typingNames,
  transfers,
  incomingOffers,
  clipboardSnippets = [],
  peerCount = 0,
  incomingHistoryRequests = [],
  historyRequested = false,
  historyReceivedFrom = null,
  previewVoice,
  previewAttachment,
  chatWallpaper = 'none',
  compact = false,
  onSendText,
  onSendTyping,
  onSendFile,
  onReactMessage,
  onShareClipboard,
  onRequestHistory,
  onApproveHistory,
  onDismissHistory,
  onAcceptFileOffer,
  onDeclineFileOffer,
  onCancelTransfer,
  onPauseTransfer,
  onResumeTransfer,
  onReselectResumeFile,
  onReleaseFile,
  registerUrl: _registerUrl,
  onZoomImage,
  onNotify,
}: ChatViewProps) {
  const [draft, setDraft] = useState('');
  const [showEmoji, setShowEmoji] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [showClipboard, setShowClipboard] = useState(false);
  const [clipboardDraft, setClipboardDraft] = useState('');
  const [copiedClipId, setCopiedClipId] = useState<string | null>(null);
  const [dismissedHistoryBanner, setDismissedHistoryBanner] = useState(false);
  const [replyTo, setReplyTo] = useState<ReplyTarget | null>(null);
  const [reactPickerMsgId, setReactPickerMsgId] = useState<string | null>(null);
  const [isBundlingZip, setIsBundlingZip] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [pendingFile, setPendingFile] = useState<PendingAttachment | null>(null);
  const [pendingVoice, setPendingVoice] = useState<PendingVoice | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);

  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const resumeFileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingResumeIdRef = useRef<string | null>(null);
  const emojiWrapRef = useRef<HTMLDivElement | null>(null);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTypingSentRef = useRef(0);
  const pendingFileUrlRef = useRef<string | null>(null);
  const pendingVoiceUrlRef = useRef<string | null>(null);
  const dragDepthRef = useRef(0);

  const recorderRef = useRef<{
    mediaRecorder: MediaRecorder;
    stream: MediaStream;
    chunks: Blob[];
    startedAt: number;
  } | null>(null);
  const recTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const prevThreadRef = useRef(threadId);
  const nearBottomRef = useRef(true);

  const threadTransfers = transfers.filter((t) => t.thread === threadId);
  const threadOffers = incomingOffers.filter((o) => o.thread === threadId);
  const preferredStorageMode = getPreferredStorageMode();
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredMessages = normalizedQuery
    ? messages.filter((m) => {
        if (m.text?.toLowerCase().includes(normalizedQuery)) return true;
        if (m.name?.toLowerCase().includes(normalizedQuery)) return true;
        if (m.file?.name?.toLowerCase().includes(normalizedQuery)) return true;
        if (m.replyToSender?.toLowerCase().includes(normalizedQuery)) return true;
        if (m.replyToPreview?.toLowerCase().includes(normalizedQuery)) return true;
        return false;
      })
    : messages;

  // Enable directory picking cleanly without non-standard JSX prop warnings
  useEffect(() => {
    const el = folderInputRef.current as (HTMLInputElement & { webkitdirectory?: boolean }) | null;
    if (el) {
      el.webkitdirectory = true;
    }
  }, []);

  // Scroll tracking
  const handleScroll = () => {
    const el = listRef.current;
    if (!el) return;
    nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  };

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const threadChanged = prevThreadRef.current !== threadId;
    if (threadChanged) {
      prevThreadRef.current = threadId;
      nearBottomRef.current = true;
      setShowEmoji(false);
      setReplyTo(null);
      setReactPickerMsgId(null);
      setShowSearch(false);
      setSearchQuery('');
      setDismissedHistoryBanner(false);
      el.scrollTop = el.scrollHeight;
      return;
    }
    const last = messages[messages.length - 1];
    if (nearBottomRef.current || (last && last.from === myId)) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, threadId, myId]);

  // Close emoji / reaction pickers on outside click or Escape
  useEffect(() => {
    if (!showEmoji && !reactPickerMsgId) return;
    const onDown = (e: MouseEvent) => {
      if (showEmoji && emojiWrapRef.current && !emojiWrapRef.current.contains(e.target as Node)) {
        setShowEmoji(false);
      }
      if (reactPickerMsgId && !(e.target as HTMLElement | null)?.closest('[data-react-popover]')) {
        setReactPickerMsgId(null);
      }
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowEmoji(false);
        setReactPickerMsgId(null);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [showEmoji, reactPickerMsgId]);

  // Cleanup recorder on unmount
  const stopRecording = useCallback((keep: boolean): Promise<Blob | null> => {
    return new Promise((resolve) => {
      if (recTimerRef.current) {
        clearInterval(recTimerRef.current);
        recTimerRef.current = null;
      }
      setIsRecording(false);
      const active = recorderRef.current;
      recorderRef.current = null;
      if (!active) {
        resolve(null);
        return;
      }
      active.mediaRecorder.onstop = () => {
        active.stream.getTracks().forEach((t) => t.stop());
        if (keep) {
          resolve(new Blob(active.chunks, { type: active.mediaRecorder.mimeType || 'audio/webm' }));
        } else {
          resolve(null);
        }
      };
      try {
        active.mediaRecorder.stop();
      } catch {
        active.stream.getTracks().forEach((t) => t.stop());
        resolve(null);
      }
    });
  }, []);

  const clearPendingFile = useCallback(() => {
    setPendingFile((prev) => {
      if (prev?.url) {
        try {
          URL.revokeObjectURL(prev.url);
        } catch {
          // Ignore
        }
      }
      pendingFileUrlRef.current = null;
      return null;
    });
  }, []);

  const clearPendingVoice = useCallback(() => {
    setPendingVoice((prev) => {
      if (prev?.url) {
        try {
          URL.revokeObjectURL(prev.url);
        } catch {
          // Ignore
        }
      }
      pendingVoiceUrlRef.current = null;
      return null;
    });
  }, []);

  useEffect(() => {
    lastTypingSentRef.current = 0;
  }, [threadId]);

  useEffect(() => {
    return () => {
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
      if (recTimerRef.current) clearInterval(recTimerRef.current);
      if (pendingFileUrlRef.current) {
        try {
          URL.revokeObjectURL(pendingFileUrlRef.current);
        } catch {
          // Ignore
        }
        pendingFileUrlRef.current = null;
      }
      if (pendingVoiceUrlRef.current) {
        try {
          URL.revokeObjectURL(pendingVoiceUrlRef.current);
        } catch {
          // Ignore
        }
        pendingVoiceUrlRef.current = null;
      }
      if (recorderRef.current) {
        recorderRef.current.stream.getTracks().forEach((t) => t.stop());
        try {
          recorderRef.current.mediaRecorder.stop();
        } catch {
          // Ignore
        }
        recorderRef.current = null;
      }
    };
  }, []);

  const submitText = () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    onSendText(threadId, trimmed, replyTo);
    setDraft('');
    setReplyTo(null);
    setShowEmoji(false);
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    lastTypingSentRef.current = 0;
    onSendTyping(threadId, false);
  };

  const handleInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    setDraft(e.target.value);
    const now = Date.now();
    if (e.target.value.trim() && now - lastTypingSentRef.current >= 1500) {
      lastTypingSentRef.current = now;
      onSendTyping(threadId, true);
    }
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(() => {
      lastTypingSentRef.current = 0;
      onSendTyping(threadId, false);
    }, 2000);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape' && replyTo) {
      e.preventDefault();
      setReplyTo(null);
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submitText();
    }
  };

  const queueFile = async (file: File) => {
    if (!previewAttachment) {
      await onSendFile(threadId, file);
      return;
    }
    clearPendingFile();
    const isLarge = file.size > INLINE_FILE_MAX_BYTES;
    const url = isLarge ? '' : URL.createObjectURL(file);
    pendingFileUrlRef.current = url || null;
    let textPreview: string | undefined;
    if (!isLarge && file.type.startsWith('text/')) {
      try {
        textPreview = await file.slice(0, 300).text();
      } catch {
        textPreview = undefined;
      }
    }
    setPendingFile({ file, url, textPreview });
  };

  const queueBundledFiles = async (fileList: FileList | File[], forceZip = false) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    if (!forceZip && files.length === 1) {
      await queueFile(files[0]);
      return;
    }
    setIsBundlingZip(true);
    try {
      const firstRel = (files[0] as File & { webkitRelativePath?: string }).webkitRelativePath;
      const rootFolder = firstRel && firstRel.includes('/') ? firstRel.split('/')[0] : undefined;
      const zipFile = await bundleFilesToZip(files, rootFolder ? `${rootFolder}.zip` : undefined);
      onNotify(`Bundled ${files.length} files into ${zipFile.name}`, 'info');
      await queueFile(zipFile);
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Could not bundle selected files into a .zip archive.';
      onNotify(msg, 'error');
    } finally {
      setIsBundlingZip(false);
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (files.length > 0) void queueBundledFiles(files, false);
  };

  const handleFolderChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (files.length > 0) void queueBundledFiles(files, true);
  };

  const handleResumeFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const transferId = pendingResumeIdRef.current;
    pendingResumeIdRef.current = null;
    if (file && transferId) {
      onReselectResumeFile(transferId, file);
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          void queueFile(file);
          return;
        }
      }
    }
  };

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!e.dataTransfer.types.includes('Files')) return;
    dragDepthRef.current += 1;
    setIsDragging(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDragging(false);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDragging(false);
    const files = e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
    if (files.length > 0) void queueBundledFiles(files, false);
  };

  const startRecording = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onNotify('Voice recording requires microphone access over HTTPS or localhost.', 'error');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks: Blob[] = [];
      const mediaRecorder = new MediaRecorder(stream);
      mediaRecorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      const startedAt = Date.now();
      recorderRef.current = { mediaRecorder, stream, chunks, startedAt };
      mediaRecorder.start();
      setRecSeconds(0);
      setIsRecording(true);
      setShowEmoji(false);
      recTimerRef.current = setInterval(() => {
        setRecSeconds(Math.floor((Date.now() - startedAt) / 1000));
      }, 400);
    } catch {
      onNotify('Microphone permission is needed to record a voice note.', 'error');
    }
  };

  const finishRecording = async () => {
    const startedAt = recorderRef.current?.startedAt || Date.now();
    const duration = Math.max(1, (Date.now() - startedAt) / 1000);
    const blob = await stopRecording(true);
    if (!blob) return;
    const mime = (blob.type || 'audio/webm').toLowerCase();
    const ext =
      mime.includes('mp4') || mime.includes('m4a') || mime.includes('aac')
        ? 'm4a'
        : mime.includes('ogg')
          ? 'ogg'
          : mime.includes('wav')
            ? 'wav'
            : 'webm';
    const file = new File([blob], `voice_note_${Date.now()}.${ext}`, { type: blob.type });
    if (!previewVoice) {
      await onSendFile(threadId, file);
      return;
    }
    clearPendingVoice();
    const url = URL.createObjectURL(file);
    pendingVoiceUrlRef.current = url;
    setPendingVoice({ file, url, duration });
  };

  const containerWidth = compact ? 'w-full px-3' : 'w-full max-w-3xl mx-auto px-4 sm:px-6';

  return (
    <div
      className="relative flex-1 min-h-0 flex flex-col bg-[#F6F7F8] dark:bg-[#090A0C]"
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      {/* Drag-and-drop overlay */}
      {isDragging && (
        <div className="pointer-events-none absolute inset-3 z-20 rounded-2xl border-2 border-dashed border-zinc-400 bg-white/85 dark:border-zinc-600 dark:bg-[#111216]/90 backdrop-blur-xs grid place-items-center animate-fade-in">
          <div className="text-center">
            <Upload className="h-6 w-6 mx-auto text-zinc-700 dark:text-zinc-200 mb-2" strokeWidth={1.75} />
            <div className="font-display text-sm font-semibold text-zinc-950 dark:text-zinc-100">
              Drop file or files to send
            </div>
            <div className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              Multiple files automatically bundle into a .zip
            </div>
          </div>
        </div>
      )}

      {/* Compact chat utility bar: pending offers, search & shared clipboard */}
      <div className="shrink-0 border-b border-zinc-200/80 dark:border-zinc-800/80 bg-white/90 dark:bg-[#111216]/90 px-3 sm:px-4 py-1.5">
        <div className={`${compact ? 'w-full' : 'w-full max-w-3xl mx-auto'} flex items-center justify-between gap-2`}>
          <div className="flex items-center gap-2 min-w-0 text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
            {threadOffers.length > 0 && (
              <span className="font-medium text-blue-600 dark:text-blue-400 truncate">
                {threadOffers.length} incoming file {threadOffers.length === 1 ? 'offer' : 'offers'}
              </span>
            )}
            {threadOffers.length > 0 && normalizedQuery && <span aria-hidden="true">·</span>}
            {normalizedQuery ? (
              <span className="truncate">
                {filteredMessages.length} of {messages.length} matches
              </span>
            ) : threadOffers.length === 0 ? (
              <span className="truncate">
                {messages.length > 0 ? `${messages.length} messages` : 'Direct P2P thread'}
              </span>
            ) : null}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {!isDm && onRequestHistory && peerCount > 0 && !historyReceivedFrom && (
              <button
                type="button"
                disabled={historyRequested}
                onClick={onRequestHistory}
                title={
                  historyRequested
                    ? 'Waiting for a room member to share recent chat'
                    : 'Request recent room chat history from connected members'
                }
                aria-label={historyRequested ? 'History requested' : 'Request room history'}
                className="h-8 px-2 sm:px-2.5 rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 disabled:opacity-55 disabled:cursor-default dark:border-zinc-800 dark:bg-[#14161B] dark:text-zinc-300 dark:hover:bg-[#1A1C22] text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <History className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} />
                {!compact && (
                  <span className="hidden sm:inline">
                    {historyRequested ? 'Requested…' : 'History'}
                  </span>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setShowSearch((v) => {
                  const next = !v;
                  if (!next) setSearchQuery('');
                  else setTimeout(() => searchInputRef.current?.focus(), 20);
                  return next;
                });
              }}
              aria-label="Search messages"
              title="Search messages"
              className={`h-8 px-2 sm:px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                showSearch
                  ? 'border-zinc-950 bg-zinc-950 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                  : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-[#14161B] dark:text-zinc-300 dark:hover:bg-[#1A1C22]'
              }`}
            >
              <Search className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} />
              {!compact && <span className="hidden sm:inline">Search</span>}
            </button>
            <button
              type="button"
              onClick={() => setShowClipboard((v) => !v)}
              aria-label="Shared quick clipboard"
              title="Shared quick clipboard"
              className={`h-8 px-2 sm:px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer tabular-nums whitespace-nowrap ${
                showClipboard
                  ? 'border-zinc-950 bg-zinc-950 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                  : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-[#14161B] dark:text-zinc-300 dark:hover:bg-[#1A1C22]'
              }`}
            >
              <Clipboard className="h-3.5 w-3.5 shrink-0" strokeWidth={1.85} />
              {!compact && <span className="hidden sm:inline">Clipboard</span>}
              {clipboardSnippets.length > 0 && (
                <span className="font-mono text-[10px] opacity-80">{clipboardSnippets.length}</span>
              )}
            </button>
          </div>
        </div>

        {/* Consent-based P2P history approval banner (single-member approval) */}
        {!isDm && incomingHistoryRequests.length > 0 && (
          <div className={`${compact ? 'w-full' : 'w-full max-w-3xl mx-auto'} mt-2 space-y-1.5`}>
            {incomingHistoryRequests.map((req) => (
              <div
                key={req.requestId}
                className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 rounded-xl border border-amber-300/70 bg-amber-50/70 px-3 py-2 text-xs dark:border-amber-500/30 dark:bg-amber-950/25 animate-fade-in"
              >
                <div className="min-w-0 flex items-center gap-2 text-zinc-900 dark:text-zinc-100">
                  <History className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span className="truncate">
                    <strong className="font-semibold">{req.requesterName}</strong> asked for recent room chat (DMs excluded)
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                  <button
                    type="button"
                    onClick={() => onDismissHistory?.(req.requestId)}
                    className="h-7 px-2.5 rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-[#14161B] dark:text-zinc-300 dark:hover:bg-zinc-800 text-[11px] font-medium cursor-pointer"
                  >
                    Ignore
                  </button>
                  <button
                    type="button"
                    onClick={() => onApproveHistory?.(req.requestId)}
                    className="h-7 px-2.5 rounded-lg bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white text-[11px] font-medium cursor-pointer"
                  >
                    Share history
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Newcomer room history request banner */}
        {!isDm &&
          peerCount > 0 &&
          !historyReceivedFrom &&
          onRequestHistory &&
          !dismissedHistoryBanner &&
          messages.length <= 3 && (
            <div
              className={`${compact ? 'w-full' : 'w-full max-w-3xl mx-auto'} mt-2 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 rounded-xl border border-zinc-200 bg-[#F6F7F8] px-3 py-2 text-xs dark:border-zinc-800 dark:bg-[#14161B] animate-fade-in`}
            >
              <div className="min-w-0 flex items-center gap-2 text-zinc-800 dark:text-zinc-200">
                <History className="h-3.5 w-3.5 shrink-0 text-zinc-500 dark:text-zinc-400" />
                <span className="truncate">
                  New to this room? Request recent shared messages (DMs excluded).
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                <button
                  type="button"
                  disabled={historyRequested}
                  onClick={onRequestHistory}
                  className="h-7 px-2.5 rounded-lg bg-zinc-950 text-white hover:bg-zinc-800 disabled:opacity-55 disabled:cursor-default dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white text-[11px] font-medium cursor-pointer"
                >
                  {historyRequested ? 'Requested…' : 'Request history'}
                </button>
                <button
                  type="button"
                  onClick={() => setDismissedHistoryBanner(true)}
                  aria-label="Dismiss history prompt"
                  className="grid h-7 w-7 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

        {showSearch && (
          <div className={`${compact ? 'w-full' : 'w-full max-w-3xl mx-auto'} mt-2 flex items-center gap-1.5`}>
            <div className="relative flex-1 min-w-0">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-zinc-400" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by message, sender, attachment, or quote…"
                className="h-8 w-full rounded-lg border border-zinc-200 bg-[#F6F7F8] pl-8 pr-8 text-xs text-zinc-950 placeholder:text-zinc-500 outline-none focus:border-zinc-400 dark:border-zinc-800 dark:bg-[#181A20] dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-zinc-600"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 grid h-6 w-6 place-items-center rounded text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {showClipboard && (
          <div className={`${compact ? 'w-full' : 'w-full max-w-3xl mx-auto'} mt-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-[#F6F7F8] dark:bg-[#14161B] p-2.5 space-y-2 animate-fade-in`}>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={clipboardDraft}
                onChange={(e) => setClipboardDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && clipboardDraft.trim()) {
                    e.preventDefault();
                    onShareClipboard?.(clipboardDraft);
                    setClipboardDraft('');
                  }
                }}
                placeholder="Share a text snippet to room clipboard…"
                className="h-8 flex-1 min-w-0 rounded-lg border border-zinc-200 bg-white px-2.5 text-xs text-zinc-950 placeholder:text-zinc-500 outline-none focus:border-zinc-400 dark:border-zinc-800 dark:bg-[#111216] dark:text-zinc-100 dark:placeholder:text-zinc-400"
              />
              <button
                type="button"
                disabled={!clipboardDraft.trim()}
                onClick={() => {
                  if (!clipboardDraft.trim()) return;
                  onShareClipboard?.(clipboardDraft);
                  setClipboardDraft('');
                }}
                className="h-8 px-2.5 rounded-lg bg-zinc-950 text-white hover:bg-zinc-800 disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white text-xs font-medium cursor-pointer shrink-0"
              >
                Share
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    const txt = await navigator.clipboard.readText();
                    if (txt.trim()) {
                      onShareClipboard?.(txt);
                    } else {
                      onNotify('Clipboard is empty.', 'info');
                    }
                  } catch {
                    onNotify('Allow clipboard access or paste directly into the box.', 'info');
                  }
                }}
                className="h-8 px-2.5 rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-[#111216] dark:text-zinc-200 dark:hover:bg-zinc-800 text-xs font-medium cursor-pointer shrink-0"
              >
                Paste
              </button>
            </div>
            {clipboardSnippets.length === 0 ? (
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 px-1">
                No shared snippets yet. Up to 15 snippets sync across the room in memory.
              </p>
            ) : (
              <div className="max-h-36 overflow-y-auto thin-scroll space-y-1">
                {clipboardSnippets.map((clip) => (
                  <div
                    key={clip.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-[#111216] px-2.5 py-1.5 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-mono text-[11px] text-zinc-900 dark:text-zinc-100">
                        {clip.text}
                      </div>
                      <div className="text-[10px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                        {clip.senderId === myId ? 'You' : clip.senderName} · {formatTime(clip.ts)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(clip.text).then(() => {
                          setCopiedClipId(clip.id);
                          setTimeout(() => setCopiedClipId(null), 1500);
                        }).catch(() => {
                          onNotify('Could not copy snippet.', 'error');
                        });
                      }}
                      className="h-7 px-2 rounded-md border border-zinc-200 dark:border-zinc-700 text-[11px] font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 inline-flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      {copiedClipId === clip.id ? (
                        <Check className="h-3 w-3 text-emerald-500" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      <span>{copiedClipId === clip.id ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Message list */}
      <div
        ref={listRef}
        onScroll={handleScroll}
        className={`flex-1 min-h-0 overflow-y-auto thin-scroll py-5 ${
          chatWallpaper !== 'none' ? `chat-wallpaper-${chatWallpaper}` : ''
        }`}
      >
        <div className={`${containerWidth} flex flex-col`}>
          {messages.length === 0 ? (
            <div className={`${compact ? 'py-12' : 'py-24'} max-w-md`}>
              <h3 className="font-display text-base font-semibold tracking-tight text-zinc-950 dark:text-[#F4F5F7]">
                {isDm ? `Private conversation with ${threadLabel}` : 'Shared room is ready'}
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                {isDm
                  ? 'Messages, voice notes, and files stay between the two of you over a direct channel.'
                  : 'Everything posted here travels directly to connected peers—nothing is stored on a server.'}
              </p>
              {!compact && (
                <div className="mt-4 flex flex-wrap items-center gap-4 text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  {!isDm && onRequestHistory && peerCount > 0 && (
                    <button
                      type="button"
                      disabled={historyRequested}
                      onClick={onRequestHistory}
                      className="inline-flex items-center gap-1.5 underline underline-offset-4 decoration-zinc-300 hover:decoration-zinc-900 disabled:opacity-50 dark:decoration-zinc-700 dark:hover:decoration-zinc-200 cursor-pointer"
                    >
                      <History className="h-3.5 w-3.5" />
                      <span>
                        {historyRequested
                          ? 'History requested…'
                          : 'Request recent room history'}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 underline underline-offset-4 decoration-zinc-300 hover:decoration-zinc-900 dark:decoration-zinc-700 dark:hover:decoration-zinc-200 cursor-pointer"
                  >
                    <Paperclip className="h-3.5 w-3.5" />
                    <span>Attach file(s)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => folderInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 underline underline-offset-4 decoration-zinc-300 hover:decoration-zinc-900 dark:decoration-zinc-700 dark:hover:decoration-zinc-200 cursor-pointer"
                  >
                    <FolderArchive className="h-3.5 w-3.5" />
                    <span>Send folder (.zip)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void startRecording()}
                    className="inline-flex items-center gap-1.5 underline underline-offset-4 decoration-zinc-300 hover:decoration-zinc-900 dark:decoration-zinc-700 dark:hover:decoration-zinc-200 cursor-pointer"
                  >
                    <Mic className="h-3.5 w-3.5" />
                    <span>Record voice note</span>
                  </button>
                </div>
              )}
            </div>
          ) : filteredMessages.length === 0 ? (
            <div className="py-16 text-center text-xs text-zinc-500 dark:text-zinc-400">
              No messages matching &ldquo;{searchQuery.trim()}&rdquo;.
            </div>
          ) : (
            filteredMessages.map((msg, idx) => {
              const prev = idx > 0 ? filteredMessages[idx - 1] : null;
              const isMe = msg.from === myId;
              const showHistoryDivider =
                !isDm &&
                Boolean(msg.historySharedBy) &&
                (!prev || !prev.historySharedBy);
              const isGrouped =
                Boolean(prev) &&
                !showHistoryDivider &&
                prev!.from === msg.from &&
                msg.ts - prev!.ts < 3 * 60 * 1000;
              const f = msg.file;
              const isVoiceNote = Boolean(f && f.name.startsWith('voice_note'));
              const reactions = Object.entries(msg.reactions || {}).filter(
                ([, senders]) => senders.length > 0,
              );
              const replyLabelSender = isMe ? 'You' : msg.name;
              const replyPreviewSource =
                msg.text || (f ? (isVoiceNote ? 'Voice note' : f.name) : '');

              return (
                <div
                  key={msg.id}
                  className={`group flex flex-col ${isMe ? 'items-end' : 'items-start'} ${
                    idx === 0 ? '' : isGrouped ? 'mt-1' : 'mt-4'
                  } animate-rise-in`}
                >
                  {showHistoryDivider && (
                    <div className="w-full my-3 flex items-center gap-3 text-[11px] text-zinc-500 dark:text-zinc-400">
                      <span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
                      <span>Room history shared by {msg.historySharedBy}</span>
                      <span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
                    </div>
                  )}
                  {!isGrouped && (
                    <div className="mb-1 px-1 flex items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                      <span className="font-medium text-zinc-700 dark:text-zinc-300">
                        {isMe ? 'You' : msg.name}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{formatTime(msg.ts)}</span>
                    </div>
                  )}

                  <div className={`relative flex items-end gap-1.5 w-full max-w-full ${isMe ? 'flex-row-reverse' : 'flex-row'}`}>
                    <div
                      className={`min-w-0 ${compact ? 'max-w-[calc(100%-4.25rem)]' : 'max-w-[calc(100%-4.25rem)] sm:max-w-[min(560px,85%)]'} break-words text-[14.5px] leading-relaxed ${
                        isMe
                          ? 'rounded-2xl rounded-br-md bg-zinc-950 text-white dark:bg-zinc-100 dark:text-zinc-950 px-3.5 py-2.5'
                          : 'rounded-2xl rounded-bl-md bg-white text-zinc-950 border border-zinc-200/90 dark:bg-[#14161B] dark:text-[#F4F5F7] dark:border-zinc-800/90 px-3.5 py-2.5'
                      }`}
                    >
                      {msg.replyToPreview && (
                        <div
                          className={`mb-2 rounded-lg border-l-2 px-2.5 py-1.5 text-xs ${
                            isMe
                              ? 'border-white/50 bg-white/10 text-white/90 dark:border-zinc-950/40 dark:bg-black/10 dark:text-zinc-900'
                              : 'border-zinc-400 bg-zinc-100 text-zinc-700 dark:border-zinc-600 dark:bg-[#1B1E25] dark:text-zinc-300'
                          }`}
                        >
                          {msg.replyToSender && (
                            <div className="font-semibold text-[11px] truncate">
                              {msg.replyToSender}
                            </div>
                          )}
                          <div className="truncate opacity-85">{msg.replyToPreview}</div>
                        </div>
                      )}

                      {msg.text && <p className="whitespace-pre-wrap">{msg.text}</p>}

                      {f && (() => {
                        const isInline =
                          f.inline !== false && Boolean(f.url) && !f.savedDirect && !f.cleared;
                        const canClearTemp = Boolean(!isInline && f.url && (f.opfsName || f.storageMode === 'memory'));
                        const subtitleParts = [formatBytes(f.size)];
                        if (f.savedDirect) subtitleParts.push('Saved to device');
                        else if (f.cleared) subtitleParts.push('Temp copy cleared');
                        else if (f.note) subtitleParts.push(f.note);
                        else if (!isInline && f.url) subtitleParts.push('Ready to save');

                        return (
                          <div className="space-y-2">
                            {isInline && f.mime.startsWith('image/') && (
                              <img
                                src={f.url}
                                alt={f.name}
                                onClick={() => onZoomImage(f.url, f.name)}
                                className="max-h-64 w-auto rounded-xl object-cover cursor-zoom-in block bg-black/5 dark:bg-white/5"
                              />
                            )}

                            {isInline && f.mime.startsWith('video/') && (
                              <video
                                controls
                                playsInline
                                src={f.url}
                                className="max-h-64 w-full rounded-xl block bg-black"
                              />
                            )}

                            {isInline && f.mime.startsWith('audio/') && (
                              <audio
                                controls
                                src={f.url}
                                className="h-9 w-full max-w-[260px] block"
                              />
                            )}

                            {isInline && f.text && (
                              <pre
                                className={`max-h-36 overflow-auto thin-scroll rounded-xl p-2.5 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap ${
                                  isMe
                                    ? 'bg-white/10 text-white/95 dark:bg-black/10 dark:text-zinc-950'
                                    : 'bg-zinc-100 text-zinc-800 dark:bg-[#1B1E25] dark:text-zinc-200'
                                }`}
                              >
                                {f.text}
                              </pre>
                            )}

                            <div className="flex items-center justify-between gap-3 pt-0.5">
                              <div className="flex items-center gap-2 min-w-0">
                                {isVoiceNote ? (
                                  <Mic className="h-3.5 w-3.5 shrink-0 opacity-75" />
                                ) : f.savedDirect ? (
                                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                                ) : (
                                  <FileText className="h-3.5 w-3.5 shrink-0 opacity-75" />
                                )}
                                <div className="min-w-0 text-xs">
                                  <div className="truncate font-medium">
                                    {isVoiceNote ? 'Voice note' : f.name}
                                  </div>
                                  <div className="opacity-65 tabular-nums text-[11px] truncate">
                                    {subtitleParts.join(' · ')}
                                  </div>
                                </div>
                              </div>

                              {isInline && f.url && (
                                <a
                                  href={f.url}
                                  download={f.name}
                                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg hover:bg-black/10 dark:hover:bg-white/10 transition-colors"
                                  title={`Save ${f.name}`}
                                  aria-label={`Save ${f.name}`}
                                >
                                  <Download className="h-3.5 w-3.5" strokeWidth={1.85} />
                                </a>
                              )}

                              {!isInline && f.url && !f.savedDirect && !f.cleared && (
                                <div className="flex items-center gap-1 shrink-0">
                                  <a
                                    href={f.url}
                                    download={f.name}
                                    className={`inline-flex h-8 px-2.5 items-center gap-1 rounded-lg text-[11px] font-medium transition-colors ${
                                      isMe
                                        ? 'bg-white/15 hover:bg-white/25 dark:bg-black/10 dark:hover:bg-black/20'
                                        : 'bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white'
                                    }`}
                                    title={`Save ${f.name}`}
                                  >
                                    <Download className="h-3 w-3" strokeWidth={2} />
                                    <span>Save</span>
                                  </a>
                                  {canClearTemp && (
                                    <button
                                      type="button"
                                      onClick={() => onReleaseFile(threadId, msg.id)}
                                      title="Clear temporary browser copy"
                                      aria-label={`Clear temporary copy of ${f.name}`}
                                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg hover:bg-black/10 dark:hover:bg-white/10 opacity-75 hover:opacity-100 transition-colors cursor-pointer"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.85} />
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })()}
                    </div>

                    {/* Hover / tap actions: Reply & React */}
                    <div className="flex items-center gap-0.5 shrink-0 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                      <button
                        type="button"
                        onClick={() => {
                          setReplyTo({
                            id: msg.id,
                            sender: replyLabelSender,
                            preview: buildReplyPreview(replyPreviewSource) || 'Message',
                          });
                          inputRef.current?.focus();
                        }}
                        title="Reply"
                        aria-label="Reply to message"
                        className="grid h-7 w-7 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                      >
                        <CornerUpLeft className="h-3.5 w-3.5" strokeWidth={1.85} />
                      </button>
                      {onReactMessage && (
                        <button
                          type="button"
                          data-react-popover="true"
                          onClick={() =>
                            setReactPickerMsgId((curr) => (curr === msg.id ? null : msg.id))
                          }
                          title="Add reaction"
                          aria-label="Add reaction"
                          className="grid h-7 w-7 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                        >
                          <Smile className="h-3.5 w-3.5" strokeWidth={1.85} />
                        </button>
                      )}
                    </div>

                    {reactPickerMsgId === msg.id && onReactMessage && (
                      <div
                        data-react-popover="true"
                        className={`absolute bottom-full mb-1.5 z-30 flex items-center gap-0.5 rounded-xl border border-zinc-200 bg-white p-1 shadow-lg dark:border-zinc-700 dark:bg-[#14161B] animate-pop-in ${
                          isMe ? 'right-0' : 'left-0'
                        }`}
                      >
                        {QUICK_REACTIONS.map((emo) => (
                          <button
                            key={emo}
                            type="button"
                            onClick={() => {
                              onReactMessage(threadId, msg.id, emo);
                              setReactPickerMsgId(null);
                            }}
                            className="grid h-7 w-7 place-items-center rounded-lg text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                          >
                            {emo}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Emoji reaction chips */}
                  {reactions.length > 0 && (
                    <div className="mt-1 flex flex-wrap items-center gap-1 px-0.5">
                      {reactions.map(([emoji, peerIds]) => {
                        const reactedByMe = peerIds.includes(myId);
                        return (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => onReactMessage?.(threadId, msg.id, emoji)}
                            className={`h-6 px-2 rounded-lg border text-xs inline-flex items-center gap-1 tabular-nums transition-colors cursor-pointer ${
                              reactedByMe
                                ? 'border-blue-500/50 bg-blue-500/10 text-blue-700 dark:border-blue-400/50 dark:bg-blue-400/15 dark:text-blue-300'
                                : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-[#14161B] dark:text-zinc-300 dark:hover:bg-[#1A1C22]'
                            }`}
                          >
                            <span>{emoji}</span>
                            <span className="font-mono text-[11px]">{peerIds.length}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Composer dock */}
      <div className={`${containerWidth} shrink-0 pb-3 sm:pb-4 space-y-2`}>
        {/* Typing & offline note */}
        <div className="min-h-[18px] px-1 flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
          <span className="truncate">
            {typingNames.length > 0
              ? `${typingNames.join(', ')} ${typingNames.length === 1 ? 'is' : 'are'} typing…`
              : isDm && !peerOnline
                ? 'Peer is offline — messages will not be delivered.'
                : ''}
          </span>
        </div>

        {/* Incoming large-file offers (awaiting Accept / Decline) */}
        {threadOffers.map((offer) => (
          <div
            key={offer.key}
            className="flex flex-wrap sm:flex-nowrap items-center gap-3 rounded-2xl border border-zinc-300 bg-white px-3.5 py-2.5 dark:border-zinc-700 dark:bg-[#14161B] animate-rise-in"
          >
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-zinc-100 text-zinc-800 dark:bg-[#1D2028] dark:text-zinc-200">
              <FileDown className="h-5 w-5" strokeWidth={1.75} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-semibold text-zinc-950 dark:text-zinc-100">
                {offer.fileName}
              </div>
              <div className="truncate text-[11px] text-zinc-600 dark:text-zinc-400 tabular-nums">
                {offer.senderName} · {formatBytes(offer.size)}
              </div>
              <div className="truncate text-[10.5px] text-zinc-500 dark:text-zinc-500">
                {storageModeHint(preferredStorageMode)}
              </div>
            </div>
            <div className="flex items-center gap-1.5 ml-auto shrink-0">
              <button
                type="button"
                onClick={() => onDeclineFileOffer(offer.key)}
                className="h-9 px-3 rounded-xl text-xs font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
              >
                Decline
              </button>
              <button
                type="button"
                onClick={() => void onAcceptFileOffer(offer.key)}
                className="h-9 px-3.5 rounded-xl text-xs font-medium bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white transition-colors cursor-pointer"
              >
                Accept
              </button>
            </div>
          </div>
        ))}

        {/* Active, paused & pending transfers */}
        <input
          ref={resumeFileInputRef}
          type="file"
          onChange={handleResumeFileChange}
          className="hidden"
          tabIndex={-1}
          aria-hidden="true"
        />
        {threadTransfers.map((tr) => {
          if (tr.status === 'offer-out') {
            const targetLabel =
              tr.waitingCount && tr.waitingCount > 1
                ? `${tr.waitingCount} peers`
                : tr.peerName || 'peer';
            return (
              <div
                key={tr.id}
                className="flex items-center gap-3 rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 dark:border-zinc-800 dark:bg-[#111216]"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium text-zinc-800 dark:text-zinc-200">
                    Waiting for {targetLabel} to accept {tr.fileName}
                  </div>
                  <div className="text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                    {typeof tr.size === 'number' ? `${formatBytes(tr.size)} · ` : ''}No data sent yet
                  </div>
                </div>
                {tr.cancellable && (
                  <button
                    type="button"
                    onClick={() => onCancelTransfer(tr.id)}
                    className="h-9 sm:h-8 px-2.5 shrink-0 rounded-lg text-[11px] font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                )}
              </div>
            );
          }

          if (tr.status === 'paused') {
            const peerLabel = tr.direction === 'sending' ? tr.peerName : tr.senderName;
            const pausedTitle =
              tr.direction === 'sending'
                ? `${tr.fileName}${peerLabel ? ` to ${peerLabel}` : ''}`
                : `${tr.fileName}${peerLabel ? ` from ${peerLabel}` : ''}`;
            const statusHint = tr.needsFilePick
              ? 'Re-select file to resume'
              : tr.pauseReason === 'disconnected'
                ? 'Connection lost — will auto-resume'
                : tr.pauseReason === 'peer'
                  ? `Paused by ${peerLabel || 'peer'}`
                  : 'Paused';
            const pausedMeta: string[] = [];
            if (typeof tr.size === 'number') {
              pausedMeta.push(`${formatBytes(tr.transferredBytes ?? 0)} / ${formatBytes(tr.size)}`);
            }
            if (tr.storageMode) {
              pausedMeta.push(storageModeTag(tr.storageMode));
            }
            pausedMeta.push(statusHint);

            return (
              <div
                key={tr.id}
                className="rounded-xl border border-amber-300/70 bg-white px-3.5 py-2.5 dark:border-amber-500/30 dark:bg-[#111216]"
              >
                <div className="flex items-center justify-between gap-2 text-xs mb-1.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="h-2 w-2 rounded-full bg-amber-500 shrink-0" aria-hidden="true" />
                    <span className="truncate text-zinc-900 dark:text-zinc-100 font-medium">
                      {pausedTitle}
                    </span>
                  </div>
                  <span className="font-mono tabular-nums text-zinc-500 dark:text-zinc-400 shrink-0">
                    {tr.progress}%
                  </span>
                </div>
                <div className="h-1 w-full rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                  <div
                    className="h-full w-full origin-left rounded-full bg-amber-500 dark:bg-amber-400 transition-transform duration-150"
                    style={{ transform: `scaleX(${tr.progress / 100})` }}
                  />
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-[11px] text-zinc-600 dark:text-zinc-400 tabular-nums">
                    {pausedMeta.join(' · ')}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                    {tr.cancellable && (
                      <button
                        type="button"
                        onClick={() => onCancelTransfer(tr.id)}
                        className="h-9 sm:h-8 px-2.5 rounded-lg text-xs font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                      >
                        Discard
                      </button>
                    )}
                    {tr.needsFilePick ? (
                      <button
                        type="button"
                        onClick={() => {
                          pendingResumeIdRef.current = tr.id;
                          resumeFileInputRef.current?.click();
                        }}
                        className="h-9 sm:h-8 px-3 rounded-lg text-xs font-medium bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <FolderSearch className="h-3.5 w-3.5" strokeWidth={2} />
                        <span>Re-select file</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onResumeTransfer(tr.id)}
                        className="h-9 sm:h-8 px-3 rounded-lg text-xs font-medium bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Play className="h-3.5 w-3.5" strokeWidth={2} />
                        <span>Resume</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          }

          const title =
            tr.status === 'finishing'
              ? tr.direction === 'sending'
                ? `Waiting for ${tr.peerName || 'peer'} to save ${tr.fileName}…`
                : `Finishing ${tr.fileName}…`
              : tr.direction === 'sending'
                ? `Sending ${tr.fileName}${tr.peerName ? ` to ${tr.peerName}` : ''}`
                : `Receiving ${tr.fileName}${tr.senderName ? ` from ${tr.senderName}` : ''}`;

          const metaParts: string[] = [];
          if (typeof tr.size === 'number') {
            metaParts.push(`${formatBytes(tr.transferredBytes ?? 0)} / ${formatBytes(tr.size)}`);
          }
          if (tr.speedBps && tr.speedBps > 0 && tr.status !== 'finishing') {
            metaParts.push(`${formatBytes(tr.speedBps)}/s`);
          }
          if (tr.etaLabel && tr.status !== 'finishing') {
            metaParts.push(`${tr.etaLabel} left`);
          }
          if (tr.storageMode) {
            metaParts.push(storageModeTag(tr.storageMode));
          }
          if (tr.compressed) {
            metaParts.push('gzip');
          }

          return (
            <div
              key={tr.id}
              className="rounded-xl border border-zinc-200 bg-white px-3.5 py-2 dark:border-zinc-800 dark:bg-[#111216]"
            >
              <div className="flex items-center justify-between gap-2 text-xs mb-1.5">
                <span className="truncate text-zinc-800 dark:text-zinc-200 font-medium">
                  {title}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <span className="font-mono tabular-nums text-zinc-500 dark:text-zinc-400 mr-0.5">
                    {tr.progress}%
                  </span>
                  {tr.resumable && tr.status !== 'finishing' && (
                    <button
                      type="button"
                      onClick={() => onPauseTransfer(tr.id)}
                      aria-label={`Pause ${tr.fileName}`}
                      title="Pause transfer"
                      className="grid h-8 w-8 sm:h-7 sm:w-7 place-items-center rounded-md text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 transition-colors cursor-pointer"
                    >
                      <Pause className="h-3.5 w-3.5" strokeWidth={2} />
                    </button>
                  )}
                  {tr.cancellable && (
                    <button
                      type="button"
                      onClick={() => onCancelTransfer(tr.id)}
                      aria-label={`Cancel ${tr.fileName}`}
                      title="Cancel transfer"
                      className="grid h-8 w-8 sm:h-7 sm:w-7 place-items-center rounded-md text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 transition-colors cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" strokeWidth={2} />
                    </button>
                  )}
                </div>
              </div>
              <div className="h-1 w-full rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                <div
                  className="h-full w-full origin-left rounded-full bg-zinc-950 dark:bg-zinc-100 transition-transform duration-150"
                  style={{ transform: `scaleX(${tr.progress / 100})` }}
                />
              </div>
              {metaParts.length > 0 && (
                <div className="mt-1 truncate text-[10.5px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                  {metaParts.join(' · ')}
                </div>
              )}
            </div>
          );
        })}

        {/* Voice preview bar */}
        {pendingVoice && (
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-zinc-200 bg-white px-3.5 py-2.5 dark:border-zinc-800 dark:bg-[#111216] animate-rise-in">
            <audio controls src={pendingVoice.url} className="h-9 flex-1 min-w-[160px]" />
            <span className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums whitespace-nowrap">
              {formatDuration(pendingVoice.duration)} · {formatBytes(pendingVoice.file.size)}
            </span>
            <div className="flex items-center gap-1.5 ml-auto">
              <button
                type="button"
                onClick={clearPendingVoice}
                className="h-9 px-3 rounded-xl text-xs font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800 cursor-pointer"
              >
                Discard
              </button>
              <button
                type="button"
                onClick={() => {
                  const file = pendingVoice.file;
                  clearPendingVoice();
                  void onSendFile(threadId, file);
                }}
                className="h-9 px-3.5 rounded-xl text-xs font-medium bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white cursor-pointer"
              >
                Send
              </button>
            </div>
          </div>
        )}

        {/* Attachment preview bar */}
        {pendingFile && (() => {
          const isLarge = pendingFile.file.size > INLINE_FILE_MAX_BYTES;
          return (
            <div className="flex items-center gap-3 rounded-2xl border border-zinc-200 bg-white px-3.5 py-2.5 dark:border-zinc-800 dark:bg-[#111216] animate-rise-in">
              <div className="shrink-0">
                {pendingFile.url && pendingFile.file.type.startsWith('image/') ? (
                  <img
                    src={pendingFile.url}
                    alt={pendingFile.file.name}
                    className="h-12 w-12 rounded-xl object-cover"
                  />
                ) : pendingFile.url && pendingFile.file.type.startsWith('video/') ? (
                  <video
                    muted
                    src={pendingFile.url}
                    className="h-12 w-16 rounded-xl object-cover bg-black"
                  />
                ) : (
                  <div className="grid h-11 w-11 place-items-center rounded-xl bg-zinc-100 text-zinc-600 dark:bg-[#1A1C22] dark:text-zinc-300">
                    <FileText className="h-5 w-5" strokeWidth={1.75} />
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-medium text-zinc-950 dark:text-zinc-100">
                  {pendingFile.file.name}
                </div>
                <div className="truncate text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                  {formatBytes(pendingFile.file.size)}
                  {isLarge ? ' · Receiver will accept & save directly' : ''}
                </div>
                {pendingFile.textPreview && (
                  <p className="mt-0.5 truncate font-mono text-[10.5px] text-zinc-500 dark:text-zinc-400">
                    {pendingFile.textPreview}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={clearPendingFile}
                  aria-label="Discard attachment"
                  className="grid h-9 w-9 place-items-center rounded-xl text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const file = pendingFile.file;
                    clearPendingFile();
                    void onSendFile(threadId, file);
                  }}
                  className="h-9 px-3.5 rounded-xl text-xs font-medium bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white cursor-pointer"
                >
                  {isLarge ? 'Send offer' : 'Send'}
                </button>
              </div>
            </div>
          );
        })()}

        {/* Active recording bar OR standard composer */}
        {replyTo && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs dark:border-zinc-800 dark:bg-[#111216] animate-rise-in">
            <div className="min-w-0 flex-1 border-l-2 border-zinc-400 pl-2.5 dark:border-zinc-600">
              <div className="font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                Replying to {replyTo.sender}
              </div>
              <div className="truncate text-zinc-500 dark:text-zinc-400">{replyTo.preview}</div>
            </div>
            <button
              type="button"
              onClick={() => setReplyTo(null)}
              aria-label="Cancel reply"
              className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {isRecording ? (
          <div className="h-[54px] flex items-center gap-3 rounded-2xl border border-red-200 bg-white px-4 dark:border-red-900/60 dark:bg-[#111216] animate-fade-in">
            <span className="h-2.5 w-2.5 rounded-full bg-red-500 animate-pulse shrink-0" />
            <span className="font-mono text-sm font-medium tabular-nums text-zinc-950 dark:text-zinc-100">
              {formatDuration(recSeconds)}
            </span>
            <span className="text-xs text-zinc-500 dark:text-zinc-400 flex-1 truncate">
              Recording voice note…
            </span>
            <button
              type="button"
              onClick={() => void stopRecording(false)}
              className="h-9 px-3 rounded-xl text-xs font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void finishRecording()}
              className="h-9 px-3.5 rounded-xl text-xs font-medium bg-red-600 text-white hover:bg-red-500 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Square className="h-3 w-3 fill-current" />
              <span>Stop</span>
            </button>
          </div>
        ) : (
          <div className="relative min-w-0 flex items-center gap-0.5 sm:gap-1 rounded-2xl border border-zinc-200 bg-white p-1.5 focus-within:border-zinc-400 dark:border-zinc-800 dark:bg-[#111216] dark:focus-within:border-zinc-600 transition-colors">
            <div ref={emojiWrapRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() => setShowEmoji((v) => !v)}
                aria-label="Insert emoji"
                title="Emoji"
                className="grid h-9 w-9 sm:h-10 sm:w-10 shrink-0 place-items-center rounded-xl text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-[#1A1C22] dark:hover:text-zinc-100 transition-colors cursor-pointer"
              >
                <Smile className="h-[19px] w-[19px]" strokeWidth={1.75} />
              </button>
              {showEmoji && (
                <div className="absolute bottom-12 left-0 z-30 w-56 rounded-2xl border border-zinc-200 bg-white p-2 shadow-xl shadow-zinc-950/10 dark:border-zinc-800 dark:bg-[#14161B] dark:shadow-black/50 animate-pop-in">
                  <div className="grid grid-cols-5 gap-0.5">
                    {EMOJIS.map((emo) => (
                      <button
                        key={emo}
                        type="button"
                        onClick={() => {
                          setDraft((d) => d + emo);
                          inputRef.current?.focus();
                        }}
                        className="grid h-10 w-10 place-items-center rounded-xl text-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                      >
                        {emo}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={isBundlingZip}
              onClick={() => fileInputRef.current?.click()}
              aria-label="Attach files"
              title="Attach file(s) — multi-select zips automatically"
              className="grid h-9 w-9 sm:h-10 sm:w-10 shrink-0 place-items-center rounded-xl text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950 disabled:opacity-45 dark:text-zinc-400 dark:hover:bg-[#1A1C22] dark:hover:text-zinc-100 transition-colors cursor-pointer"
            >
              <Paperclip className="h-[19px] w-[19px]" strokeWidth={1.75} />
            </button>

            <button
              type="button"
              disabled={isBundlingZip}
              onClick={() => folderInputRef.current?.click()}
              aria-label="Send folder as zip"
              title="Bundle folder into .zip and send"
              className="grid h-9 w-9 sm:h-10 sm:w-10 shrink-0 place-items-center rounded-xl text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950 disabled:opacity-45 dark:text-zinc-400 dark:hover:bg-[#1A1C22] dark:hover:text-zinc-100 transition-colors cursor-pointer"
            >
              <FolderArchive className="h-[19px] w-[19px]" strokeWidth={1.75} />
            </button>

            <button
              type="button"
              onClick={() => void startRecording()}
              aria-label="Record voice note"
              title="Record voice note"
              className="grid h-9 w-9 sm:h-10 sm:w-10 shrink-0 place-items-center rounded-xl text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-[#1A1C22] dark:hover:text-zinc-100 transition-colors cursor-pointer"
            >
              <Mic className="h-[19px] w-[19px]" strokeWidth={1.75} />
            </button>

            <input
              ref={inputRef}
              type="text"
              value={draft}
              onChange={handleInputChange}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              autoComplete="off"
              placeholder={
                isBundlingZip
                  ? 'Zipping files…'
                  : isDm
                    ? `Message ${threadLabel}…`
                    : 'Message shared room…'
              }
              className="h-10 flex-1 min-w-0 bg-transparent px-2 text-sm text-zinc-950 placeholder:text-zinc-500 outline-none dark:text-[#F4F5F7] dark:placeholder:text-zinc-400"
            />

            <button
              type="button"
              onClick={submitText}
              disabled={!draft.trim()}
              aria-label="Send message"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-zinc-950 text-white hover:bg-zinc-800 disabled:bg-zinc-200 disabled:text-zinc-400 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white dark:disabled:bg-zinc-800 dark:disabled:text-zinc-500 transition-colors cursor-pointer disabled:cursor-default"
            >
              <ArrowUp className="h-[18px] w-[18px]" strokeWidth={2.2} />
            </button>

            <input
              ref={fileInputRef}
              type="file"
              multiple
              onChange={handleFileChange}
              className="hidden"
            />
            <input
              ref={folderInputRef}
              type="file"
              multiple
              onChange={handleFolderChange}
              className="hidden"
            />
          </div>
        )}
      </div>
    </div>
  );
}
