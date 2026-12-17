import type { Metadata } from "next";
import { OPERATOR_CONTACT, OPERATOR_NAME } from "~/lib/operator";
import { isHydraConfigured } from "~/server/clients/hydradb";
import { TrustClawBrand } from "../_components/trustclaw-brand";

export const metadata: Metadata = {
  title: "Privacy",
  description: "What Claw stores, who sees it, and how to delete it.",
};

// Keep this in step with what the app does: Google's sign-in screen links here.
const sections = (): { title: string; points: string[] }[] => [
  {
    title: "Signing in with Google",
    points: [
      "Google gives Claw your name, email address and profile picture.",
      "They are used only to create your account, sign you in and show you which Google account is connected.",
      "Signing in does not give Claw access to your Gmail, Calendar, Drive or contacts.",
    ],
  },
  {
    title: "What Claw stores",
    points: [
      "Your account: name, email, username and a scrambled (hashed) password if you set one.",
      "Your sign-ins: the time, IP address and browser of each session.",
      "What you put in or make: chats, agents, schedules, pictures and settings.",
      "Memory: what you or your agents save from chats, the text of the files and links you add, and what agents outside Claw send here for you.",
      "Incognito messages. They stay out of your chat and nothing from them goes into memory, but they are stored.",
      "The API keys you add, encrypted before they are saved.",
    ],
  },
  {
    title: "Who else receives it",
    points: [
      "Your messages, and the memories and files that help answer them, go to the AI company whose key you added, such as Anthropic or OpenAI. Its own privacy policy applies.",
      isHydraConfigured()
        ? "Your memories and files are kept with HydraDB, with a copy of your chats."
        : "If you connect your own HydraDB, the text of your memories and files is copied to it, so that it can search them.",
      "Other services you connect, such as Composio, Smallest.ai or Telegram, receive what they need to do their part.",
      "When you make an avatar from a picture, your browser looks for the face in it. Only if your browser isn't sure, the picture also goes to your AI model, as your messages do.",
      "If you talk to Claw by microphone, your browser's own speech service turns it into text.",
      "If you join a shared space, its members can see your name and what you share there. Its owner can also see your email address.",
      "Claw runs on Vercel and keeps its data in a Neon database.",
      "Your data is not sold, used for ads or used to train AI models by Claw.",
    ],
  },
  {
    title: "Who can see it here",
    points: [
      `Claw is run by ${OPERATOR_NAME}, who can reach the database to keep the site working. Chats are not end-to-end encrypted, so don't store anything here you couldn't risk.`,
    ],
  },
  {
    title: "Cookies",
    points: [
      "One kind of cookie, to keep you signed in. No ads or tracking cookies.",
    ],
  },
  {
    title: "Deleting your data",
    points: [
      "Deleting a chat does not delete the memories saved from it. Delete those one by one: open Context graph, then Memories.",
      "Settings, then Account, then Delete my agent removes the agents you made here, their chats, all your memories and files, pictures and saved keys.",
      "It leaves agents from outside Claw that you connected, and your shared spaces. Remove those in the Office.",
      "The copy in your own HydraDB goes too if you tick the box for it. Otherwise it is yours to delete there.",
      "To remove your login and anything you shared in a space, use the contact below.",
    ],
  },
];

export default function Page() {
  return (
    <div className="bg-background min-h-svh px-4 py-12 md:py-20">
      <main className="mx-auto flex max-w-2xl flex-col gap-10">
        <TrustClawBrand size="md" logoLink="/" />
        <div className="space-y-2">
          <h1 className="font-heading text-3xl font-semibold tracking-tight">
            Privacy
          </h1>
          <p className="text-muted-foreground text-sm">
            Last updated December 17, 2026
          </p>
        </div>
        {sections().map((section) => (
          <section key={section.title} className="space-y-3">
            <h2 className="text-lg font-semibold">{section.title}</h2>
            <ul className="text-muted-foreground list-disc space-y-2 pl-5 leading-relaxed">
              {section.points.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
          </section>
        ))}
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Contact</h2>
          <p className="text-muted-foreground leading-relaxed">
            {OPERATOR_NAME},{" "}
            <a
              className="text-foreground underline underline-offset-4"
              href={`mailto:${OPERATOR_CONTACT}`}
            >
              {OPERATOR_CONTACT}
            </a>
          </p>
        </section>
      </main>
    </div>
  );
}
