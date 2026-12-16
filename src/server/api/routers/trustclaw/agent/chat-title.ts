// A chat is called after its first message until somebody names it.
export const UNTITLED = "New chat";

export function titleFrom(message: string): string {
  return message.trim().slice(0, 60) || UNTITLED;
}
