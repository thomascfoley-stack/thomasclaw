import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { SpaceHeader } from "./space-header";

const header = (names: string[]) =>
  renderToStaticMarkup(
    <SpaceHeader
      name="Team"
      members={names.map((name, i) => ({ userId: name, name, mine: i === 0 }))}
      bots={[]}
    />,
  );

// With eight names in one line it was wider than a phone.
it("names a few members and counts the rest", () => {
  expect(header(["Ana", "Bob", "Cleo", "Dan"])).toContain(
    ">you, Bob, Cleo, Dan<",
  );
  expect(
    header(["Ana", "Bob", "Cleo", "Dan", "Eve", "Fay", "Gus", "Hal"]),
  ).toContain(">you, Bob, Cleo and 5 more<");
});
