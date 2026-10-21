// Who the Radar tools act as: the instance's user, who must pass the Radar
// gate, and the conversation the run writes to (so drafts link back to it).
export type RadarToolActor = {
  userId: string;
  email: string;
  conversationId: string;
};
