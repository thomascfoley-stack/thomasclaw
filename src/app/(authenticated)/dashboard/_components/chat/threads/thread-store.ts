import { create } from "zustand";

interface OpenThread {
  parentId: string;
  threadId: string;
}

interface ThreadState {
  // The thread shown beside its parent chat, if any.
  open: OpenThread | null;
  // A message typed in the parent's composer and sent "in a new thread":
  // the thread's chat takes it once and sends it as its first message.
  drafts: Record<string, string>;
  openThread: (thread: OpenThread & { draft?: string }) => void;
  closeThread: () => void;
  takeDraft: (threadId: string) => string | null;
}

export const useThreadStore = create<ThreadState>()((set, get) => ({
  open: null,
  drafts: {},
  openThread: ({ parentId, threadId, draft }) =>
    set((state) => ({
      open: { parentId, threadId },
      drafts: draft ? { ...state.drafts, [threadId]: draft } : state.drafts,
    })),
  closeThread: () => set({ open: null }),
  takeDraft: (threadId) => {
    const draft = get().drafts[threadId];
    if (!draft) return null;
    set((state) => ({
      drafts: Object.fromEntries(
        Object.entries(state.drafts).filter(([id]) => id !== threadId),
      ),
    }));
    return draft;
  },
}));
