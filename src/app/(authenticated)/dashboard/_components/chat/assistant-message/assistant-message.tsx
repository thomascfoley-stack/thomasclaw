"use client";

import { memo, useState, useRef, useEffect, useMemo } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import dayjs from "~/lib/dayjs";
import { Copy, Check, RefreshCw } from "lucide-react";
import { ShareToCompanyButton } from "~/components/core/share-to-company-button";
import { SHARE_TEXT_MAX } from "~/server/office/spaces/limits";
import type { UIMessage } from "@ai-sdk/react";
import type { ChatStatus, DynamicToolUIPart, ToolUIPart } from "ai";
import { isToolUIPart } from "ai";
import { cn } from "~/lib/utils";
import { showErrorToast } from "~/components/core/toast-notifications";
import { SaveToMemoryButton } from "./save-to-memory-button";
import { MemoryCard } from "./memory-card";
import {
  parseMemoryResult,
  type MemoryCardData,
} from "../../tool-results/memory/schema";
import { ThinkingIndicator } from "./thinking-indicator";
import { ToolCallSegment } from "./tool-call-segment";
import { isAgentReplyPart } from "../../tool-results/agent-reply/schema";
import { CodeBlock } from "./code-block";
import { messageMeta } from "../message-metadata";
import { stripToolResultEchoes } from "~/server/api/routers/trustclaw/agent/strip-tool-echoes";
import { PROSE_CLASSES } from "./prose-classes";

// Assistant replies regularly contain external links and code - links must
// never navigate the chat away, and tables must scroll instead of blowing out
// the bubble width.
const MARKDOWN_COMPONENTS: Components = {
  a: ({ node: _node, ...props }) => (
    <a {...props} target="_blank" rel="noopener noreferrer" />
  ),
  pre: ({ node: _node, ...props }) => <CodeBlock {...props} />,
  table: ({ node: _node, ...props }) => (
    <div className="overflow-x-auto">
      <table {...props} />
    </div>
  ),
};

type TextUIPart = { type: "text"; text: string };

type MessageSegment =
  | { kind: "text"; parts: TextUIPart[] }
  | { kind: "tool-call"; part: DynamicToolUIPart | ToolUIPart }
  | { kind: "memory"; toolCallId: string; items: MemoryCardData[] };

function segmentParts(parts: UIMessage["parts"]): MessageSegment[] {
  const segments: MessageSegment[] = [];
  let textAccum: TextUIPart[] = [];

  for (const part of parts) {
    if (part.type === "text") {
      textAccum.push(part);
    } else if (isToolUIPart(part)) {
      if (textAccum.length > 0) {
        segments.push({ kind: "text", parts: textAccum });
        textAccum = [];
      }
      const memory = parseMemoryResult(part);
      const last = segments[segments.length - 1];
      const lastItem = last?.kind === "memory" ? last.items[0] : undefined;
      if (
        memory &&
        last?.kind === "memory" &&
        lastItem?.action === memory.action &&
        lastItem.content === memory.content
      ) {
        // The same text saved to several buckets reads as one card.
        last.items.push(memory);
      } else if (memory) {
        segments.push({
          kind: "memory",
          toolCallId: part.toolCallId,
          items: [memory],
        });
      } else {
        segments.push({ kind: "tool-call", part });
      }
    }
  }
  if (textAccum.length > 0) {
    segments.push({ kind: "text", parts: textAccum });
  }
  return segments;
}

interface AssistantMessageProps {
  message: UIMessage;
  conversationId: string;
  status: ChatStatus;
  onOpenTerminal: () => void;
  // Set only on the last assistant message while idle - re-runs the turn.
  onRegenerate?: () => void;
  // A group chat: once members answered, only their cards show.
  room?: boolean;
}

// Memoized: message objects are referentially stable per row (useChat only
// replaces the streaming message), `status` differs from "ready" only on the
// last message, and the callbacks are stable (useCallback in chat-view /
// use-chat-hook) - so historical replies skip re-rendering per streaming tick.
export const AssistantMessage = memo(function AssistantMessage({
  message,
  conversationId,
  status,
  onOpenTerminal,
  onRegenerate,
  room = false,
}: AssistantMessageProps) {
  const [copied, setCopied] = useState(false);
  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout>>(null);

  useEffect(() => {
    return () => {
      if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
    };
  }, []);

  // Re-segmenting on every parent re-render (frequent during streaming + voice
  // transcript updates) is wasted work when this message's parts are unchanged.
  const allSegments = useMemo(
    () => segmentParts(message.parts),
    [message.parts],
  );
  // In a room the members speak; the room's own text (if the model wrote
  // any) is hidden once at least one member answered.
  const segments = useMemo(
    () =>
      room && message.parts.some(isAgentReplyPart)
        ? allSegments.filter((s) => s.kind !== "text")
        : allSegments,
    [room, message.parts, allSegments],
  );

  const meta = messageMeta(message);
  const tokenTotal = (meta.inputTokens ?? 0) + (meta.outputTokens ?? 0);

  const getFullTextContent = () =>
    segments
      .filter(
        (s): s is Extract<MessageSegment, { kind: "text" }> =>
          s.kind === "text",
      )
      .map((s) => stripToolResultEchoes(s.parts.map((p) => p.text).join("")))
      .filter(Boolean)
      .join("\n");

  const hasTextContent = segments.some((s) => s.kind === "text");

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(getFullTextContent());
    } catch {
      showErrorToast("Couldn't copy. Select the text and copy it by hand.");
      return;
    }
    setCopied(true);
    if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
    copyTimeoutRef.current = setTimeout(() => setCopied(false), 2000);
  };

  if (segments.length === 0) {
    if (status === "error") {
      return (
        <div className="text-destructive flex items-center gap-2 py-2 text-sm">
          <span>
            Something went wrong. Your message wasn&apos;t lost - try sending it
            again.
          </span>
        </div>
      );
    }

    if (status === "streaming" || status === "submitted") {
      return <ThinkingIndicator />;
    }

    return null;
  }

  return (
    <div className="space-y-1">
      {segments.map((segment, idx) => {
        if (segment.kind === "text") {
          const textContent = stripToolResultEchoes(
            segment.parts.map((p) => p.text).join(""),
          );
          if (!textContent) return null;

          return (
            <div key={`text-${idx}`}>
              <div className={`min-w-0 flex-1 ${PROSE_CLASSES}`}>
                <Markdown
                  remarkPlugins={[remarkGfm]}
                  rehypePlugins={[rehypeHighlight]}
                  components={MARKDOWN_COMPONENTS}
                >
                  {textContent}
                </Markdown>
              </div>
            </div>
          );
        }

        if (segment.kind === "memory") {
          return (
            <div key={segment.toolCallId} className="my-2">
              <MemoryCard
                items={segment.items}
                onOpenDetails={() => {
                  onOpenTerminal();
                  window.dispatchEvent(
                    new CustomEvent("tool-focus", {
                      detail: { toolCallId: segment.toolCallId },
                    }),
                  );
                }}
              />
            </div>
          );
        }

        return (
          <ToolCallSegment
            key={segment.part.toolCallId}
            toolCall={segment.part}
            conversationId={conversationId}
            onOpenTerminal={onOpenTerminal}
          />
        );
      })}

      {hasTextContent && (
        <div
          className={cn(
            "duration-base -m-2 flex items-center gap-1 transition-opacity",
            // Quiet until you reach for them; the latest reply keeps its
            // actions in view.
            !onRegenerate &&
              "md:opacity-0 md:group-focus-within/msg:opacity-100 md:group-hover/msg:opacity-100",
          )}
        >
          <button
            onClick={() => void handleCopy()}
            aria-label={copied ? "Copied" : "Copy reply"}
            title="Copy"
            className="text-muted-foreground/70 hover:text-foreground duration-fast ease-out-quad p-2 transition-colors"
          >
            {copied ? (
              <Check className="size-3.5" />
            ) : (
              <Copy className="size-3.5" />
            )}
          </button>
          {status !== "streaming" && status !== "submitted" && (
            <SaveToMemoryButton getText={getFullTextContent} />
          )}
          {status !== "streaming" && status !== "submitted" && (
            <ShareToCompanyButton
              input={{
                from: "message",
                messageId: message.id,
                text: getFullTextContent().slice(0, SHARE_TEXT_MAX),
              }}
              preview={getFullTextContent()}
              className="text-muted-foreground/50 hover:text-muted-foreground size-7.5"
            />
          )}
          {onRegenerate && (
            <button
              onClick={onRegenerate}
              aria-label="Regenerate reply"
              title="Try again"
              className="text-muted-foreground/70 hover:text-foreground duration-fast ease-out-quad p-2 transition-colors"
            >
              <RefreshCw className="size-3.5" />
            </button>
          )}
          {(meta.createdAt !== undefined || tokenTotal > 0) && (
            <span className="text-muted-foreground/50 pl-1 text-xs">
              {meta.createdAt && dayjs(meta.createdAt).format("h:mm A")}
              {meta.createdAt && tokenTotal > 0 && " · "}
              {tokenTotal > 0 && `${tokenTotal.toLocaleString()} tokens`}
            </span>
          )}
        </div>
      )}
    </div>
  );
});
