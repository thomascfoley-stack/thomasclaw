"use client";

import { memo, useState, useRef, useEffect, useMemo } from "react";
import dayjs from "~/lib/dayjs";
import {
  Bot,
  CalendarClock,
  Copy,
  Check,
  FileText,
  Pencil,
} from "lucide-react";
import {
  parseAgentMessage,
  parseHandoffMessage,
} from "~/server/api/routers/trustclaw/agent/agent-directory";
import type { UIMessage } from "@ai-sdk/react";
import { messageMeta } from "./message-metadata";

interface UserMessageProps {
  message: UIMessage;
  // Puts the message text back in the composer to edit and send again.
  onReuse?: (text: string) => void;
}

interface RenderedAttachment {
  key: string;
  name: string;
  mediaType: string;
  url?: string;
}

// Attachments arrive two ways: as AI SDK "file" parts (live send, carry a data
// URL) or as our persisted "file-attachment" markers (reloaded history, with
// an id when the file was kept). Normalize both for display.
function extractAttachments(message: UIMessage): RenderedAttachment[] {
  const parts = message.parts as Array<Record<string, unknown>>;
  const out: RenderedAttachment[] = [];
  parts.forEach((p, i) => {
    if (p.type === "file") {
      out.push({
        key: `f${i}`,
        name: typeof p.filename === "string" ? p.filename : "file",
        mediaType: typeof p.mediaType === "string" ? p.mediaType : "",
        url: typeof p.url === "string" ? p.url : undefined,
      });
    } else if (p.type === "file-attachment") {
      out.push({
        key: `a${i}`,
        name: typeof p.name === "string" ? p.name : "file",
        mediaType: typeof p.mediaType === "string" ? p.mediaType : "",
        url: typeof p.id === "string" ? `/api/attachment/${p.id}` : undefined,
      });
    }
  });
  return out;
}

// A scheduled task's prompt, stored in these tags by the job runner
// (server/cron/run-single-job.ts). Null for anything the user typed.
function parseScheduledTask(text: string): string | null {
  return (
    /^<scheduled-task>\n?([\s\S]*?)\n?<\/scheduled-task>\s*$/.exec(text)?.[1] ??
    null
  );
}

// Memoized: message objects are referentially stable per row (useChat only
// replaces the streaming message), so historical bubbles skip re-rendering on
// every streaming tick.
export const UserMessage = memo(function UserMessage({
  message,
  onReuse,
}: UserMessageProps) {
  const [copied, setCopied] = useState(false);
  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout>>(null);

  useEffect(() => {
    return () => {
      if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
    };
  }, []);

  const rawText = message.parts
    .filter((p): p is { type: "text"; text: string } => p.type === "text")
    .map((p) => p.text)
    .join("\n");
  // A question another agent put to this one (ask_agent) is shown with who
  // asked instead of its wrapper tags.
  const fromAgent = parseAgentMessage(rawText);
  // Work another agent handed to this one (delegate_to_agent).
  const handedOver = fromAgent ? null : parseHandoffMessage(rawText);
  const scheduledTask = parseScheduledTask(rawText);
  const textContent =
    fromAgent?.text ?? handedOver?.text ?? scheduledTask ?? rawText;

  const fileAttachments = useMemo(() => extractAttachments(message), [message]);
  const { createdAt } = messageMeta(message);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(textContent);
    } catch {
      return;
    }
    setCopied(true);
    if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
    copyTimeoutRef.current = setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="flex flex-col items-end">
      {fileAttachments.length > 0 && (
        <div className="mb-1 flex max-w-[80%] flex-wrap justify-end gap-2">
          {fileAttachments.map((a) =>
            a.mediaType.startsWith("image/") && a.url ? (
              // eslint-disable-next-line @next/next/no-img-element -- inline attachment preview
              <img
                key={a.key}
                src={a.url}
                alt={a.name}
                className="border-border max-h-48 rounded-lg border object-cover"
              />
            ) : (
              <div
                key={a.key}
                className="border-border bg-muted flex items-center gap-2 rounded-lg border px-3 py-2"
              >
                <FileText className="text-muted-foreground h-4 w-4 shrink-0" />
                <span className="max-w-[200px] truncate text-xs">{a.name}</span>
              </div>
            ),
          )}
        </div>
      )}

      {fromAgent && (
        <span className="text-muted-foreground mb-1 flex items-center gap-1.5 text-xs">
          <Bot className="size-3.5" />
          Asked by {fromAgent.from}
        </span>
      )}
      {handedOver && (
        <span className="text-muted-foreground mb-1 flex items-center gap-1.5 text-xs">
          <Bot className="size-3.5" />
          Handed over by {handedOver.from}
        </span>
      )}
      {scheduledTask !== null && (
        <span className="text-muted-foreground mb-1 flex items-center gap-1.5 text-xs">
          <CalendarClock className="size-3.5" />
          Scheduled task
        </span>
      )}
      {textContent && (
        <div className="relative max-w-[80%]">
          <div className="bg-muted text-foreground rounded-lg px-3.5 py-2 text-sm md:text-[15px]">
            <p className="break-words whitespace-pre-wrap">{textContent}</p>
          </div>
        </div>
      )}

      {textContent && (
        <div className="duration-base -m-2 mt-1 mr-1 flex items-center gap-1 transition-opacity md:opacity-0 md:group-focus-within/msg:opacity-100 md:group-hover/msg:opacity-100">
          {createdAt && (
            <span className="text-muted-foreground/50 pr-1 text-xs">
              {dayjs(createdAt).format("h:mm A")}
            </span>
          )}
          {onReuse && scheduledTask === null && (
            <button
              onClick={() => onReuse(textContent)}
              aria-label="Edit and send again"
              title="Edit and send again"
              className="text-muted-foreground/70 hover:text-foreground duration-fast ease-out-quad p-2 transition-colors"
            >
              <Pencil className="size-3.5" />
            </button>
          )}
          <button
            onClick={() => void handleCopy()}
            aria-label={copied ? "Copied" : "Copy message"}
            title="Copy"
            className="text-muted-foreground/70 hover:text-foreground duration-fast ease-out-quad p-2 transition-colors"
          >
            {copied ? (
              <Check className="size-3.5" />
            ) : (
              <Copy className="size-3.5" />
            )}
          </button>
        </div>
      )}
    </div>
  );
});
