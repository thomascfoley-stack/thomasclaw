import { create } from "zustand";

interface UltraAgentState {
  // The conversation Ultra Agent is on for. Never persisted.
  enabledFor: string | null;
  enable: (conversationId: string) => void;
  disable: () => void;
  // Called with the conversation on screen: a switch on for another
  // conversation is turned off, so it never follows the user between chats.
  syncConversation: (conversationId: string) => void;
}

export const useUltraAgentStore = create<UltraAgentState>((set) => ({
  enabledFor: null,
  enable: (conversationId) => set({ enabledFor: conversationId }),
  disable: () => set({ enabledFor: null }),
  syncConversation: (conversationId) =>
    set((state) =>
      state.enabledFor !== null && state.enabledFor !== conversationId
        ? { enabledFor: null }
        : state,
    ),
}));
