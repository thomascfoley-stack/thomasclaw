import { z } from "zod";

// Better Auth's user codes: 8 characters from A-Z (no I/O) and 2-9, shown
// with or without a dash.
export const deviceCodeFormInput = z.object({
  code: z
    .string()
    .trim()
    .transform((value) => value.toUpperCase().replace(/[\s-]/g, ""))
    .pipe(
      z
        .string()
        .regex(
          /^[A-HJ-NP-Z2-9]{8}$/,
          "Enter the 8-character code from the app",
        ),
    ),
});
export type DeviceCodeFormInput = z.input<typeof deviceCodeFormInput>;
export type DeviceCodeFormOutput = z.output<typeof deviceCodeFormInput>;
