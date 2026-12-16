"use client";

import {
  useState,
  useRef,
  useEffect,
  useCallback,
  type ReactNode,
} from "react";
import {
  ArrowUp,
  MessageSquareReply,
  Square,
  Paperclip,
  X,
  FileText,
  Mic,
  Volume2,
  VolumeX,
  PhoneCall,
  PhoneOff,
  Ear,
  Loader2,
  AudioLines,
  MicOff,
} from "lucide-react";
import type { ConversationPhase } from "./use-voice-conversation";
import type { ChatStatus } from "ai";
import { VoicePicker } from "./voice-picker";
import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import { cn } from "~/lib/utils";
import { showErrorToast } from "~/components/core/toast-notifications";
import type { ChatFilePart } from "../use-chat-hook";
import { ModelPicker } from "./model-picker";
import { UltraAgentToggle } from "./ultra-agent-toggle";
import { useUltraAgentStore } from "./ultra-agent-store";
import { UltraAgentNote } from "./ultra-agent-note";
import { PersonalityControl } from "../personality-control";
import { MemoryBucketControl } from "../memory-bucket-control";
import { useSpeechDictation } from "./use-speech-dictation";
import { SlashMenu } from "./slash-menu";
import { matchSlashCommands, type SlashCommand } from "./slash-commands";

interface ChatInputProps {
  onSend: (message: string, files?: ChatFilePart[]) => void;
  onStop: () => void;
  status: ChatStatus;
  // Keys the per-conversation draft, so switching chats never destroys what
  // was typed.
  conversationId: string;
  // A server-side background run is executing for this session (no local
  // stream). Input is blocked and the stop button targets the server run.
  backgroundBusy?: boolean;
  // Adds a message to the run in flight. Resolves false when no run took it,
  // and the message is held to send when the run ends instead.
  onSteer?: (text: string) => Promise<boolean>;
  // Text to place in the composer (a starter prompt); a new nonce applies it.
  prefill?: { text: string; nonce: number };
  // A thread's composer: no model, personality or memory row under it.
  compact?: boolean;
  // Sends what is typed as the first message of a new thread instead.
  // Resolves false when the thread couldn't be opened; the text then stays.
  onStartThread?: (text: string) => Promise<boolean>;
  // Shown at the end of the context row (the chat's threads menu).
  contextSlot?: ReactNode;
  // Voice mode: speak assistant replies aloud (Smallest.ai TTS).
  voiceEnabled: boolean;
  voiceSpeaking: boolean;
  onToggleVoice: () => void;
  // Hands-free conversation loop (browser-native STT -> auto-send -> spoken reply).
  conversationSupported: boolean;
  conversationActive: boolean;
  conversationPhase: ConversationPhase;
  conversationMuted: boolean;
  onStartConversation: () => void;
  onStopConversation: () => void;
  onToggleMute: () => void;
}

const CONVERSATION_STATUS: Record<
  Exclude<ConversationPhase, "off">,
  { icon: typeof Ear; label: string }
> = {
  listening: { icon: Ear, label: "Listening…" },
  thinking: { icon: Loader2, label: "Thinking…" },
  speaking: { icon: AudioLines, label: "Speaking…" },
  muted: { icon: MicOff, label: "Muted" },
};

// Both caps must match app/api/chat/route.ts (MAX_MESSAGE_CHARS and the
// TOTAL attachment budget) - a looser client cap lets users compose sends
// the server then rejects without persisting anything. The 3MB budget is
// decoded bytes: attachments ship base64-encoded in the JSON POST body, and
// Vercel rejects request bodies over 4.5MB at the edge with an error the
// client can't parse - so the advertised cap must keep the ENCODED body under
// that platform limit.
const MAX_MESSAGE_LENGTH = 32_000;
const MAX_FILE_BYTES = 3 * 1024 * 1024;
const MAX_TOTAL_ATTACHMENT_BYTES = 3 * 1024 * 1024;
const MAX_FILES = 8;

// Drafts survive conversation switches (the composer remounts per chat).
// Session-scoped: a draft is work in progress, not something to resurrect
// days later.
function draftKey(conversationId: string): string {
  return `trustclaw-draft:${conversationId}`;
}

function loadDraft(conversationId: string): string {
  if (typeof window === "undefined") return "";
  try {
    return sessionStorage.getItem(draftKey(conversationId)) ?? "";
  } catch {
    return "";
  }
}

function saveDraft(conversationId: string, value: string): void {
  try {
    if (value) sessionStorage.setItem(draftKey(conversationId), value);
    else sessionStorage.removeItem(draftKey(conversationId));
  } catch {
    // Storage full or unavailable (private mode) - drafts are best-effort.
  }
}

function lastSentKey(conversationId: string): string {
  return `trustclaw-last-sent:${conversationId}`;
}

interface QueuedMessage {
  text: string;
  files: ChatFilePart[];
}

interface Attachment {
  id: string;
  name: string;
  mediaType: string;
  size: number;
  dataUrl: string;
  isImage: boolean;
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error("read failed"));
    reader.readAsDataURL(file);
  });
}

export function ChatInput({
  onSend,
  onStop,
  status,
  conversationId,
  backgroundBusy = false,
  onSteer,
  prefill,
  voiceEnabled,
  voiceSpeaking,
  onToggleVoice,
  conversationSupported,
  conversationActive,
  conversationPhase,
  conversationMuted,
  onStartConversation,
  onStopConversation,
  onToggleMute,
  compact = false,
  onStartThread,
  contextSlot,
}: ChatInputProps) {
  const [input, setInput] = useState(() => loadDraft(conversationId));
  const ultraAgentOn = useUltraAgentStore(
    (state) => state.enabledFor === conversationId,
  );
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [queued, setQueued] = useState<QueuedMessage | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isStreaming =
    status === "streaming" || status === "submitted" || backgroundBusy;
  const isTooLong = input.length > MAX_MESSAGE_LENGTH;
  const hasContent = input.trim().length > 0 || attachments.length > 0;
  const canSend = hasContent && !isStreaming && !isTooLong;
  const slashCommands = slashDismissed ? [] : matchSlashCommands(input);
  const slashOpen = slashCommands.length > 0;
  const activeSlash = Math.min(slashIndex, slashCommands.length - 1);

  // Land in the composer on desktop; on touch devices that would pop the
  // keyboard over the conversation.
  useEffect(() => {
    if (window.matchMedia?.("(pointer: fine)").matches) {
      textareaRef.current?.focus();
    }
  }, []);

  const prefillNonce = prefill?.nonce;
  useEffect(() => {
    if (prefillNonce === undefined || !prefill) return;
    setInput(prefill.text);
    textareaRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- apply once per nonce
  }, [prefillNonce]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const fit = () => {
      textarea.style.height = "auto";
      textarea.style.height = `${Math.min(textarea.scrollHeight, 200)}px`;
    };
    fit();
    // The first measurement can happen while the panel is still narrow (the
    // placeholder wraps and inflates scrollHeight), leaving an empty composer
    // 200px tall. Measure again whenever the width changes.
    if (typeof ResizeObserver === "undefined") return;
    let width = textarea.clientWidth;
    const observer = new ResizeObserver(() => {
      if (textarea.clientWidth === width) return;
      width = textarea.clientWidth;
      fit();
    });
    observer.observe(textarea);
    return () => observer.disconnect();
  }, [input]);

  useEffect(() => {
    saveDraft(conversationId, input);
  }, [conversationId, input]);

  const handleDictationFinal = useCallback((text: string) => {
    setInput((prev) => (prev ? `${prev} ${text}` : text));
    textareaRef.current?.focus();
  }, []);
  const {
    isSupported: micSupported,
    isListening,
    toggle: toggleDictation,
    stop: stopDictation,
  } = useSpeechDictation({ onFinal: handleDictationFinal });

  // Stop dictation if a response starts streaming.
  useEffect(() => {
    if (isStreaming && isListening) stopDictation();
  }, [isStreaming, isListening, stopDictation]);

  // Stop push-to-talk dictation when the hands-free loop starts, so two
  // SpeechRecognition instances don't fight over the mic.
  useEffect(() => {
    if (conversationActive && isListening) stopDictation();
  }, [conversationActive, isListening, stopDictation]);

  const addFiles = useCallback(
    async (files: File[]) => {
      const room = MAX_FILES - attachments.length;
      if (room <= 0) {
        showErrorToast(`You can attach up to ${MAX_FILES} files`);
        return;
      }
      const accepted: Attachment[] = [];
      // Track the running TOTAL: the server's cap is on all files together,
      // in real bytes, like the limit the messages below state.
      let totalBytes = attachments.reduce((sum, a) => sum + a.size, 0);
      for (const file of files.slice(0, room)) {
        if (file.size > MAX_FILE_BYTES) {
          showErrorToast(`"${file.name}" is over 3MB`);
          continue;
        }
        if (totalBytes + file.size > MAX_TOTAL_ATTACHMENT_BYTES) {
          showErrorToast(
            `"${file.name}" would push attachments over the 3MB total limit`,
          );
          continue;
        }
        try {
          const dataUrl = await readAsDataUrl(file);
          totalBytes += file.size;
          accepted.push({
            id: `${file.name}-${file.size}-${Math.random().toString(36).slice(2)}`,
            name: file.name,
            mediaType: file.type || "application/octet-stream",
            size: file.size,
            dataUrl,
            isImage: file.type.startsWith("image/"),
          });
        } catch {
          showErrorToast(`Couldn't read "${file.name}"`);
        }
      }
      const left = files.length - room;
      if (left > 0) {
        showErrorToast(
          `You can attach up to ${MAX_FILES} files. The last ${left === 1 ? "one was" : `${left} were`} left out.`,
        );
      }
      if (accepted.length > 0) {
        setAttachments((prev) => [...prev, ...accepted]);
      }
    },
    [attachments],
  );

  const removeAttachment = (id: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  };

  const rememberSent = useCallback(
    (text: string) => {
      try {
        if (text) sessionStorage.setItem(lastSentKey(conversationId), text);
      } catch {
        // Recall of the last message is best-effort.
      }
    },
    [conversationId],
  );

  const handleSubmit = useCallback(() => {
    if (!hasContent || isTooLong) return;
    const fileParts: ChatFilePart[] = attachments.map((a) => ({
      type: "file",
      mediaType: a.mediaType,
      url: a.dataUrl,
      filename: a.name,
    }));
    const text = input.trim();
    // Hold a message until the run ends: for attachments (a running task
    // takes text only) and when the run couldn't take the addition.
    const hold = () =>
      setQueued((prev) =>
        prev
          ? {
              text: [prev.text, text].filter(Boolean).join("\n\n"),
              files: [...prev.files, ...fileParts].slice(0, MAX_FILES),
            }
          : { text, files: fileParts },
      );
    if (isStreaming) {
      // A task is running: add this to it, so it is folded in at the next
      // step instead of waiting for the reply to finish.
      if (onSteer && text && fileParts.length === 0) {
        void onSteer(text).then((taken) => {
          if (!taken) hold();
        });
      } else {
        hold();
      }
    } else {
      onSend(text, fileParts);
      rememberSent(text);
    }
    setInput("");
    setAttachments([]);
  }, [
    hasContent,
    isTooLong,
    isStreaming,
    input,
    attachments,
    onSend,
    onSteer,
    rememberSent,
  ]);

  useEffect(() => {
    if (isStreaming || !queued) return;
    setQueued(null);
    onSend(queued.text, queued.files);
    rememberSent(queued.text);
  }, [isStreaming, queued, onSend, rememberSent]);

  const pickSlash = useCallback((command: SlashCommand) => {
    setInput(command.text);
    setSlashIndex(0);
    textareaRef.current?.focus();
  }, []);

  const editQueued = () => {
    if (!queued) return;
    setInput((prev) => [queued.text, prev].filter(Boolean).join("\n\n"));
    setQueued(null);
    textareaRef.current?.focus();
  };

  const handleStop = useCallback(() => {
    onStop();
  }, [onStop]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // IME composition: Enter commits the candidate, it doesn't send. Without
    // this guard CJK input sends half-typed messages. keyCode 229 covers
    // browsers that fire the key event before compositionend.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (slashOpen) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const step = e.key === "ArrowDown" ? 1 : -1;
        setSlashIndex(
          (activeSlash + step + slashCommands.length) % slashCommands.length,
        );
        return;
      }
      if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
        e.preventDefault();
        const command = slashCommands[activeSlash];
        if (command) pickSlash(command);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setSlashDismissed(true);
        return;
      }
    }
    if (e.key === "Escape" && isStreaming) {
      e.preventDefault();
      onStop();
      return;
    }
    if (e.key === "ArrowUp" && input === "" && !isStreaming) {
      let last = "";
      try {
        last = sessionStorage.getItem(lastSentKey(conversationId)) ?? "";
      } catch {
        last = "";
      }
      if (last) {
        e.preventDefault();
        setInput(last);
      }
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const files = Array.from(e.clipboardData.files);
    if (files.length > 0) {
      e.preventDefault();
      void addFiles(files);
    }
  };

  return (
    <div
      className={cn(
        // pb-[max(...)] keeps the composer clear of the home-indicator area
        // on notched phones without adding padding elsewhere.
        "bg-background px-3 pt-1 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:px-4 md:pb-[max(1rem,env(safe-area-inset-bottom))]",
      )}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        const files = Array.from(e.dataTransfer.files);
        if (files.length > 0) void addFiles(files);
      }}
    >
      <div className="mx-auto max-w-3xl">
        {attachments.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-2">
            {attachments.map((a) => (
              <div
                key={a.id}
                className="border-border bg-muted/50 relative flex items-center gap-2 rounded-lg border p-1.5 pr-7"
              >
                {a.isImage ? (
                  // eslint-disable-next-line @next/next/no-img-element -- local data-url preview
                  <img
                    src={a.dataUrl}
                    alt={a.name}
                    className="h-9 w-9 rounded object-cover"
                  />
                ) : (
                  <FileText className="text-muted-foreground h-5 w-5" />
                )}
                <span className="max-w-[140px] truncate text-xs">{a.name}</span>
                <button
                  type="button"
                  onClick={() => removeAttachment(a.id)}
                  className="text-muted-foreground hover:text-foreground absolute top-1 right-1"
                  aria-label="Remove attachment"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {conversationActive && conversationPhase !== "off" && (
          <div
            className={cn(
              "mb-2 flex items-center justify-between gap-2 rounded-lg border px-3 py-2",
              conversationMuted
                ? "border-border bg-muted/40"
                : "border-primary/30 bg-primary/10",
            )}
          >
            {/* role=status scoped to the label (not the whole pill) so phase
                changes announce without re-reading the mute button. */}
            <div
              role="status"
              aria-live="polite"
              className={cn(
                "flex items-center gap-2 text-sm font-medium",
                conversationMuted ? "text-muted-foreground" : "text-primary",
              )}
            >
              {(() => {
                const { icon: Icon, label } =
                  CONVERSATION_STATUS[conversationPhase];
                return (
                  <>
                    <Icon
                      className={cn(
                        "size-4",
                        !conversationMuted &&
                          conversationPhase === "thinking" &&
                          "animate-spin",
                        !conversationMuted &&
                          conversationPhase !== "thinking" &&
                          "animate-pulse",
                      )}
                    />
                    <span>{label}</span>
                  </>
                );
              })()}
            </div>
            <button
              type="button"
              onClick={onToggleMute}
              className={cn(
                "duration-fast ease-out-quad flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium transition-colors",
                conversationMuted
                  ? "text-primary hover:bg-primary/10"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
              aria-label={
                conversationMuted ? "Unmute microphone" : "Mute microphone"
              }
              aria-pressed={conversationMuted}
            >
              {conversationMuted ? (
                <>
                  <Mic className="size-3.5" />
                  Tap to talk
                </>
              ) : (
                <>
                  <MicOff className="size-3.5" />
                  Mute
                </>
              )}
            </button>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*,application/pdf,.csv,.tsv,.txt,.md,.markdown,.json,.log,.xml,.yaml,.yml"
          className="hidden"
          onChange={(e) => {
            if (e.target.files) void addFiles(Array.from(e.target.files));
            e.target.value = "";
          }}
        />

        {queued && (
          <div className="border-border bg-muted/50 mb-2 flex items-center gap-2 rounded-xl border px-3 py-2 text-sm">
            <span className="text-muted-foreground shrink-0 text-xs font-medium">
              Queued
            </span>
            <span className="min-w-0 flex-1 truncate">
              {queued.text ||
                `${queued.files.length} attachment${queued.files.length === 1 ? "" : "s"}`}
            </span>
            <Button variant="ghost" size="sm" onClick={editQueued}>
              Edit
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="size-8 shrink-0"
              aria-label="Remove queued message"
              onClick={() => setQueued(null)}
            >
              <X className="size-4" />
            </Button>
          </div>
        )}

        <div
          className={cn(
            "border-border bg-card duration-fast ease-out-quad relative rounded-xl border transition-colors",
            "focus-within:border-foreground/25",
            dragOver && "border-primary/60 bg-accent/40",
          )}
        >
          {slashOpen && (
            <SlashMenu
              commands={slashCommands}
              activeIndex={activeSlash}
              onPick={pickSlash}
              onHover={setSlashIndex}
            />
          )}
          <Textarea
            ref={textareaRef}
            value={input}
            aria-controls={slashOpen ? "composer-shortcuts" : undefined}
            onChange={(e) => {
              setInput(e.target.value);
              setSlashDismissed(false);
              setSlashIndex(0);
            }}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder={
              isStreaming
                ? "Add to this task, or type what's next"
                : "Ask anything, or type / for shortcuts"
            }
            rows={1}
            className={cn(
              "max-h-[240px] min-h-[52px] resize-none rounded-none border-0 bg-transparent px-4 pt-3.5 pb-1 text-base shadow-none md:text-[15px] dark:bg-transparent",
              "placeholder:text-muted-foreground/60",
              "focus-visible:border-0 focus-visible:ring-0",
            )}
          />

          <div className="flex items-center gap-0.5 px-2 pb-2">
            <Button
              variant="ghost"
              size="icon"
              className="shrink-0 rounded-xl"
              onClick={() => fileInputRef.current?.click()}
              aria-label="Attach files"
            >
              <Paperclip className="size-4" />
            </Button>

            {micSupported && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={cn(
                  "shrink-0 rounded-xl",
                  isListening && "bg-accent text-foreground",
                )}
                onClick={toggleDictation}
                disabled={isStreaming || conversationActive}
                aria-label={
                  isListening ? "Stop voice dictation" : "Start voice dictation"
                }
                aria-pressed={isListening}
              >
                <Mic className={cn("size-4", isListening && "animate-pulse")} />
              </Button>
            )}

            <Button
              type="button"
              variant="ghost"
              size="icon"
              className={cn(
                "shrink-0 rounded-xl",
                voiceEnabled && "bg-accent text-foreground",
              )}
              onClick={onToggleVoice}
              aria-label={
                voiceEnabled
                  ? "Turn off spoken replies"
                  : "Turn on spoken replies"
              }
              aria-pressed={voiceEnabled}
            >
              {voiceEnabled ? (
                <Volume2
                  className={cn("size-4", voiceSpeaking && "animate-pulse")}
                />
              ) : (
                <VolumeX className="size-4" />
              )}
            </Button>

            {conversationSupported && <VoicePicker disabled={isStreaming} />}

            {conversationSupported && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={cn(
                  "shrink-0 rounded-xl",
                  conversationActive && "bg-accent text-foreground",
                )}
                onClick={
                  conversationActive ? onStopConversation : onStartConversation
                }
                aria-label={
                  conversationActive
                    ? "End hands-free conversation"
                    : "Start hands-free conversation"
                }
                aria-pressed={conversationActive}
              >
                {conversationActive ? (
                  <PhoneOff className="size-4" />
                ) : (
                  <PhoneCall className="size-4" />
                )}
              </Button>
            )}
            <div className="min-w-0 flex-1" />
            {onStartThread && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="shrink-0 rounded-xl"
                aria-label="Send in a new thread"
                title="Send in a new thread"
                disabled={!input.trim() || isTooLong || attachments.length > 0}
                onClick={() => {
                  const text = input.trim();
                  void onStartThread(text).then((opened) => {
                    if (opened)
                      setInput((current) =>
                        current.trim() === text ? "" : current,
                      );
                  });
                }}
              >
                <MessageSquareReply className="size-4" />
              </Button>
            )}
            {isStreaming ? (
              <Button
                variant="default"
                size="icon"
                aria-label="Stop response"
                className="size-10 shrink-0 rounded-lg md:size-8"
                onClick={handleStop}
              >
                <Square className="size-4 fill-current" />
              </Button>
            ) : (
              <Button
                variant="brand"
                size="icon"
                aria-label="Send message"
                className={cn(
                  "size-10 shrink-0 rounded-lg md:size-8",
                  !canSend && "opacity-50",
                )}
                onClick={handleSubmit}
                disabled={!canSend}
              >
                <ArrowUp className="size-4" />
              </Button>
            )}
          </div>
        </div>

        <div
          className={cn(
            "@container mt-1.5 flex items-center justify-between gap-3",
            compact && "hidden",
          )}
        >
          <div className="flex min-w-0 flex-wrap items-center gap-0.5">
            <ModelPicker />
            <PersonalityControl compact conversationId={conversationId} />
            <MemoryBucketControl compact conversationId={conversationId} />
            {!compact && <UltraAgentToggle conversationId={conversationId} />}
            {contextSlot}
          </div>
          <p className="text-muted-foreground/70 hidden shrink-0 text-xs @3xl:block">
            {isStreaming
              ? "Enter adds to the running task, Esc stops it"
              : "Enter to send, Shift+Enter for a new line"}
          </p>
        </div>
        {ultraAgentOn && !compact && <UltraAgentNote />}
      </div>
      {isTooLong && (
        <p className="text-destructive mx-auto max-w-3xl px-4 text-xs">
          Message is too long ({input.length.toLocaleString()}/
          {MAX_MESSAGE_LENGTH.toLocaleString()})
        </p>
      )}
    </div>
  );
}
