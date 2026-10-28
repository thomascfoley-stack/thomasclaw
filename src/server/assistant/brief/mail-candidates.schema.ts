import { z } from "zod";

const address = z
  .string()
  .trim()
  .email()
  .transform((value) => value.toLowerCase());

export const briefMailInputSchema = z
  .object({
    ownAddresses: z.array(address).min(1).max(100),
    messages: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(200),
            from: address,
            // The From header as sent, display name included, for sorting.
            sender: z.string().max(1000).default(""),
            to: z.array(address).max(500),
            cc: z.array(address).max(500).default([]),
            subject: z.string().max(2000),
            date: z.string().max(200).default(""),
            snippet: z.string().max(20000).default(""),
            labelIds: z.array(z.string().max(100)).max(100).default([]),
            headers: z
              .array(
                z
                  .object({
                    name: z.string().max(200),
                    value: z.string().max(4000),
                  })
                  .strict(),
              )
              .max(200)
              .default([]),
          })
          .strict(),
      )
      .max(500),
    limit: z.number().int().min(1).max(25).default(25),
  })
  .strict();

export type BriefMailInput = z.input<typeof briefMailInputSchema>;

export const briefMailSkipReasonSchema = z.enum([
  "duplicate",
  "excluded_label",
  "own_message",
  "limit",
]);

export type BriefMailSkipReason = z.infer<typeof briefMailSkipReasonSchema>;
