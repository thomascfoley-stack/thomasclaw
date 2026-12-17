"use client";

import Markdown, { type Components } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import { AnswerPicture, InLink } from "./answer-picture";
import { CodeBlock } from "./code-block";

// Answers regularly contain external links and code - links must never
// navigate the chat away, and tables must scroll instead of blowing out the
// bubble width.
const COMPONENTS: Components = {
  a: ({ node: _node, ...props }) => (
    <InLink.Provider value={true}>
      <a {...props} target="_blank" rel="noopener noreferrer" />
    </InLink.Provider>
  ),
  img: ({ src, alt }) => (
    <AnswerPicture src={typeof src === "string" ? src : undefined} alt={alt} />
  ),
  pre: ({ node: _node, ...props }) => <CodeBlock {...props} />,
  table: ({ node: _node, ...props }) => (
    <div className="overflow-x-auto">
      <table {...props} />
    </div>
  ),
};

// What an agent wrote, anywhere it is shown: nothing in it may load from
// outside by itself.
export function AnswerMarkdown({ children }: { children: string }) {
  return (
    <Markdown
      remarkPlugins={[remarkGfm]}
      rehypePlugins={[rehypeHighlight]}
      components={COMPONENTS}
    >
      {children}
    </Markdown>
  );
}
