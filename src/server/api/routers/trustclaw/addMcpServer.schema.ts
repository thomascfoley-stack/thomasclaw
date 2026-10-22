import { z } from "zod";

// One `Name: value` per line. Names follow the HTTP token charset.
export const HEADER_LINE = /^[A-Za-z0-9-]+\s*:\s*\S.*$/;

export const addMcpServerInput = z.object({
  label: z.string().trim().min(1, "Add a label").max(60),
  url: z
    .string()
    .trim()
    .url("Enter a valid URL")
    .refine(
      (u) => u.startsWith("https://"),
      "MCP URL must start with https://",
    ),
  // Sent as `Authorization: Bearer <token>`. Leave empty when the server
  // needs no auth or when the token is embedded in the URL.
  authToken: z.string().trim().max(4096).optional(),
  // Extra request headers for servers that use an API-key header instead of
  // a bearer token, one `Name: value` per line.
  headerLines: z
    .string()
    .trim()
    .max(4096)
    .optional()
    .refine(
      (v) =>
        !v ||
        v
          .split(/\r?\n/)
          .filter((line) => line.trim().length > 0)
          .every((line) => HEADER_LINE.test(line.trim())),
      "Each line must look like `Header-Name: value`",
    ),
});

export type AddMcpServerInput = z.infer<typeof addMcpServerInput>;
