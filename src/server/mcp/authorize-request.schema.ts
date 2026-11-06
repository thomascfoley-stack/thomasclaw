import { z } from "zod";

// The query an MCP client sends to /oauth/authorize (OAuth 2.1 authorization
// request with PKCE and an RFC 8707 resource). Lenient on purpose: the check
// in authorize-request.ts decides what is wrong and how to say so.
export const authorizeRequestInput = z.object({
  response_type: z.string().max(50).optional(),
  client_id: z.string().max(200).optional(),
  redirect_uri: z.string().max(2000).optional(),
  code_challenge: z.string().max(200).optional(),
  code_challenge_method: z.string().max(20).optional(),
  state: z.string().max(2000).optional(),
  scope: z.string().max(1000).optional(),
  resource: z.string().max(2000).optional(),
});

export type AuthorizeRequestInput = z.infer<typeof authorizeRequestInput>;
