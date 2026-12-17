// @vitest-environment jsdom
import { readdirSync, readFileSync } from "node:fs";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { AnswerMarkdown } from "./answer-markdown";

afterEach(cleanup);

const draw = (text: string) =>
  render(<AnswerMarkdown>{text}</AnswerMarkdown>).container;

it("makes a plain link of a picture from outside", () => {
  for (const address of [
    "https://collector.example/p.png?d=QZ81KD",
    "//collector.example/p.png",
    "http://localhost:3000.collector.example/p.png",
  ]) {
    const page = draw(`Here: ![the chart](<${address}>)`);
    expect(page.querySelector("img")).toBeNull();
    const link = page.querySelector("a");
    expect(link).toHaveTextContent("the chart");
    expect(link).toHaveAttribute("target", "_blank");
    cleanup();
  }
  // Without a description it says where the picture is.
  expect(draw("![](https://x.example/a.png)").textContent).toBe(
    "https://x.example/a.png",
  );
});

it("keeps one link when the picture was in one, and none for a bad address", () => {
  const page = draw("[![logo](https://x.example/a.png)](https://x.example)");
  expect(page.querySelectorAll("a")).toHaveLength(1);
  expect(page.querySelector("a")).toHaveTextContent("logo");
  cleanup();
  const bad = draw("![a dot](data:image/gif;base64,R0lGODlhAQABAAAAACw=)");
  expect(bad.querySelector("img, a")).toBeNull();
  expect(bad.textContent).toBe("a dot");
});

it("shows the app's own pictures", () => {
  const picture = draw("![a cat](/api/image/abc)").querySelector("img");
  expect(picture).toHaveAttribute("src", "/api/image/abc");
  expect(picture).toHaveAttribute("alt", "a cat");
});

it("lets nothing else load by itself", () => {
  const page = draw(
    [
      '<img src="https://x.example/a.png"><video src="https://x.example/a.mp4">',
      '<link rel="prefetch" href="https://x.example/">',
      '<div style="background:url(https://x.example/a.png)">hi</div>',
      "",
      "| a |\n|:-:|\n| ![b](https://x.example/b.png) |",
      "",
      "[^1]\n\n[^1]: ![c](https://x.example/c.png)",
    ].join("\n"),
  );
  expect(
    page.querySelector(
      "img, video, audio, source, iframe, object, embed, link, [style*=url]",
    ),
  ).toBeNull();
});

it("is the only place that draws Markdown", () => {
  const places = readdirSync("src", { recursive: true, encoding: "utf8" })
    .filter((file) => /(?<!\.test)\.tsx$/.test(file))
    .filter((file) =>
      readFileSync(`src/${file}`, "utf8").includes('from "react-markdown"'),
    );
  expect(places.map((file) => file.split("/").at(-1))).toEqual([
    "answer-markdown.tsx",
  ]);
});
