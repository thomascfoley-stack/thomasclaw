// Limits the share form and the server both read. Kept apart from items.ts
// (server-only) so the client's form schema can import them.

export const SHARE_TEXT_MAX = 20_000;
export const SHARE_TITLE_MAX = 120;
