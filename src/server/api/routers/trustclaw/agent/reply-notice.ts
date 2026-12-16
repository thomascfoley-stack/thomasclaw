type MessagePart = Record<string, unknown>;

const CODE_FENCE_RE = /^\s*```/gm;

// A stored reply with a line from the app under it. The chat joins neighbouring
// text parts as they are, so the line brings its own paragraph break, and
// closes a code block the reply broke off in.
export function withNotice(
  parts: MessagePart[],
  text: string,
  mark: MessagePart = {},
): MessagePart[] {
  const last = parts[parts.length - 1];
  const before =
    last?.type === "text" && typeof last.text === "string" ? last.text : "";
  const openCode = (before.match(CODE_FENCE_RE)?.length ?? 0) % 2 === 1;
  const lead = !before ? "" : openCode ? "\n```\n\n" : "\n\n";
  return [...parts, { type: "text", text: lead + text, ...mark }];
}
