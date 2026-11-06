import {
  Activity,
  Bot,
  Brain,
  Building2,
  CalendarDays,
  FileText,
  Hash,
  Library,
  Mail,
  MessagesSquare,
  Video,
  type LucideIcon,
} from "lucide-react";
import type { MemorySourceKind } from "~/server/api/routers/trustclaw/getHydraGraph.schema";

export const SOURCE_META: Record<
  MemorySourceKind,
  { label: string; icon: LucideIcon }
> = {
  memory: { label: "Memories", icon: Brain },
  chat: { label: "Chats", icon: MessagesSquare },
  mail: { label: "Mail", icon: Mail },
  calendar: { label: "Calendar", icon: CalendarDays },
  slack: { label: "Slack", icon: Hash },
  meeting: { label: "Meetings", icon: Video },
  crm: { label: "CRM", icon: Building2 },
  file: { label: "Files & links", icon: FileText },
  activity: { label: "App activity", icon: Activity },
  office: { label: "Bot Office", icon: Bot },
  knowledge: { label: "Other knowledge", icon: Library },
};
