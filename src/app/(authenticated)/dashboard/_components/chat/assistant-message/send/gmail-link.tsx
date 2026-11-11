import { ExternalLink } from "lucide-react";

// An outbound link into the user's own Gmail; anything else is not shown.
export function GmailLink({ url, label }: { url: string; label: string }) {
  if (!url.startsWith("https://mail.google.com/")) return null;
  return (
    <a
      className="text-primary inline-flex min-h-11 items-center gap-1 text-sm underline underline-offset-4"
      href={url}
      target="_blank"
      rel="noopener noreferrer"
    >
      {label}
      <ExternalLink aria-hidden="true" className="size-3" />
    </a>
  );
}
