import { AnimateOnView } from "~/components/core/animate-on-view";
import { OPERATOR_NAME } from "~/lib/operator";

interface ComparisonRow {
  category: string;
  claw: string;
  hosted: string;
}

const ROWS: ComparisonRow[] = [
  {
    category: "Where your data lives",
    claw: `A Neon Postgres database, run by ${OPERATOR_NAME}`,
    hosted: "The vendor's cloud",
  },
  {
    category: "Model API keys",
    claw: "Yours, encrypted with AES-256-GCM at rest",
    hosted: "Held and managed by the vendor",
  },
  {
    category: "Deleting your data",
    claw: "Delete your agent in Settings and its chats and memory go too",
    hosted: "Up to the vendor",
  },
  {
    category: "Model choice",
    claw: "Any model your key unlocks",
    hosted: "The vendor's menu",
  },
  {
    category: "Who you pay for AI",
    claw: "The AI company, directly",
    hosted: "The vendor",
  },
];

export function ComparisonSection() {
  return (
    <section className="px-4 py-16 md:px-6 md:py-24 lg:py-32">
      <div className="mx-auto max-w-4xl">
        <AnimateOnView className="mb-10 md:mb-16">
          <p className="text-muted-foreground mb-4 font-mono text-xs font-medium tracking-widest uppercase">
            Your key vs theirs
          </p>
          <h2 className="text-foreground text-2xl font-bold tracking-tight md:text-3xl lg:text-4xl">
            What bringing your own key actually changes.
          </h2>
          <p className="text-muted-foreground mt-3 max-w-[65ch] text-base md:text-lg">
            Most assistants pick the model for you, and for plenty of people
            that is the right choice. Here is what moves to your side of the
            table when the agent runs on your key.
          </p>
        </AnimateOnView>

        {/* On a phone the two answers stand under each other. */}
        <AnimateOnView delay={0.1} margin="-50px">
          <table className="w-full border-collapse">
            <thead className="max-sm:hidden">
              <tr className="border-border border-b">
                <th className="py-4 pr-4 text-left" />
                <th className="text-foreground px-4 py-4 text-left text-sm font-semibold md:text-base">
                  Claw
                </th>
                <th className="text-muted-foreground px-4 py-4 text-left text-sm font-semibold md:text-base">
                  Typical assistant
                </th>
              </tr>
            </thead>
            <tbody>
              {ROWS.map((row) => (
                <tr
                  key={row.category}
                  className="border-border border-b max-sm:block max-sm:py-4"
                >
                  <td className="text-foreground align-top text-sm font-medium max-sm:block sm:py-4 sm:pr-4 md:text-base">
                    {row.category}
                  </td>
                  <td className="text-foreground align-top text-sm max-sm:mt-2 max-sm:flex sm:px-4 sm:py-4 sm:text-xs md:text-sm">
                    <span className="w-36 shrink-0 sm:hidden">Claw</span>
                    {row.claw}
                  </td>
                  <td className="text-muted-foreground align-top text-sm max-sm:mt-1 max-sm:flex sm:px-4 sm:py-4 sm:text-xs md:text-sm">
                    <span className="w-36 shrink-0 sm:hidden">
                      Typical assistant
                    </span>
                    {row.hosted}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </AnimateOnView>
      </div>
    </section>
  );
}
