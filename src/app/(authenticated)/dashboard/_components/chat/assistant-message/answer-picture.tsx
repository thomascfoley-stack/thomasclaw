"use client";

import { createContext, useContext } from "react";

// A link can't hold another one.
export const InLink = createContext(false);

const HERE = "https://here.invalid";
// Read as the browser does: "//x.example/a.png" is another site too.
function isOwn(src: string): boolean {
  try {
    return new URL(src, HERE).origin === HERE;
  } catch {
    return false;
  }
}

// A picture in an answer. A browser fetches one by itself, and what an agent
// read can talk it into an address that carries the chat's contents: only the
// app's own pictures are shown, any other becomes a link.
export function AnswerPicture({ src, alt }: { src?: string; alt?: string }) {
  const inLink = useContext(InLink);
  if (src && isOwn(src)) {
    // eslint-disable-next-line @next/next/no-img-element -- made by the agent, with unknown dimensions
    return <img src={src} alt={alt ?? ""} />;
  }
  const description = alt?.trim() ? alt : (src ?? "");
  if (!src || inLink) return description;
  return (
    <a href={src} target="_blank" rel="noopener noreferrer">
      {description}
    </a>
  );
}
