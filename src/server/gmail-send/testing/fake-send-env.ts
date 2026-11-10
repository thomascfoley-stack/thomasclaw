// Test doubles for the send module: an in-memory `assistant_send` table
// that honours the unique key and the conditional updates the protocol
// relies on, and a synthetic Composio that answers by slug.

type Value = string | number | Date | null;
export type LedgerRow = {
  id: string;
  instanceId: string;
  userId: string;
  draftId: string;
  threadId: string | null;
  previewHash: string;
  status: string;
  claimToken: string | null;
  claimedAt: Date | null;
  sendingAt: Date | null;
  sentAt: Date | null;
  sentMessageId: string | null;
  error: string | null;
  attempts: number;
};
type Field = keyof LedgerRow;
type Where = Partial<Record<Field, Value | { lt: Date }>>;
type Data = Partial<Record<Field, Value | { increment: number }>>;

function isLt(value: Value | { lt: Date }): value is { lt: Date } {
  return value !== null && typeof value === "object" && "lt" in value;
}
function isIncrement(
  value: Value | { increment: number },
): value is { increment: number } {
  return value !== null && typeof value === "object" && "increment" in value;
}

function matches(row: LedgerRow, where: Where): boolean {
  return (Object.keys(where) as Field[]).every((field) => {
    const expected = where[field];
    if (expected === undefined) return true;
    const actual = row[field];
    if (expected === null) return actual === null;
    if (isLt(expected)) {
      return actual instanceof Date && actual.getTime() < expected.lt.getTime();
    }
    if (expected instanceof Date) {
      return actual instanceof Date && actual.getTime() === expected.getTime();
    }
    return actual === expected;
  });
}

function apply(row: LedgerRow, data: Data): LedgerRow {
  const next = { ...row };
  for (const field of Object.keys(data) as Field[]) {
    const value = data[field];
    if (value === undefined) continue;
    if (isIncrement(value)) {
      next.attempts = row.attempts + value.increment;
    } else {
      Object.assign(next, { [field]: value });
    }
  }
  return next;
}

// Each call yields first, so concurrent requests interleave the way they do
// against a real database (microtasks, so fake timers don't stall it).
const tick = () => Promise.resolve();

export function createFakeLedger() {
  const rows: LedgerRow[] = [];
  let seq = 0;
  return {
    rows,
    insert(row: Partial<LedgerRow> & Pick<LedgerRow, "draftId" | "status">) {
      rows.push({
        id: `send_${++seq}`,
        instanceId: "instance_a",
        userId: "user_a",
        threadId: null,
        previewHash: "0".repeat(64),
        claimToken: null,
        claimedAt: null,
        sendingAt: null,
        sentAt: null,
        sentMessageId: null,
        error: null,
        attempts: 1,
        ...row,
      });
    },
    assistantSend: {
      findUnique: async (args: {
        where: { instanceId_draftId: { instanceId: string; draftId: string } };
      }) => {
        await tick();
        const key = args.where.instanceId_draftId;
        const row = rows.find(
          (r) => r.instanceId === key.instanceId && r.draftId === key.draftId,
        );
        return row ? { ...row } : null;
      },
      createMany: async (args: {
        data: (Data & {
          instanceId: string;
          userId: string;
          draftId: string;
        })[];
        skipDuplicates: boolean;
      }) => {
        await tick();
        let count = 0;
        for (const data of args.data) {
          const taken = rows.some(
            (r) =>
              r.instanceId === data.instanceId && r.draftId === data.draftId,
          );
          if (taken) {
            if (args.skipDuplicates) continue;
            throw new Error("unique constraint");
          }
          rows.push(
            apply(
              {
                id: `send_${++seq}`,
                instanceId: data.instanceId,
                userId: data.userId,
                draftId: data.draftId,
                threadId: null,
                previewHash: "",
                status: "sending",
                claimToken: null,
                claimedAt: null,
                sendingAt: null,
                sentAt: null,
                sentMessageId: null,
                error: null,
                attempts: 1,
              },
              data,
            ),
          );
          count += 1;
        }
        return { count };
      },
      updateMany: async (args: { where: Where; data: Data }) => {
        await tick();
        let count = 0;
        rows.forEach((row, index) => {
          if (!matches(row, args.where)) return;
          rows[index] = apply(row, args.data);
          count += 1;
        });
        return { count };
      },
    },
  };
}

// One shared instance: the test's db mock and the test itself import it.
export const fakeLedger = createFakeLedger();

export function resetFakeLedger(): void {
  fakeLedger.rows.length = 0;
}

export const b64 = (text: string) =>
  Buffer.from(text, "utf8").toString("base64url");

export function draftResponse(
  options: {
    id?: string;
    to?: string;
    subject?: string;
    body?: string;
    attachment?: boolean;
    wrap?: "response_data" | "raw";
  } = {},
) {
  const draft = {
    id: options.id ?? "r-123",
    message: {
      id: "feed01",
      threadId: "thread-9",
      labelIds: ["DRAFT"],
      payload: {
        mimeType: options.attachment ? "multipart/mixed" : "text/plain",
        headers: [
          { name: "To", value: options.to ?? "Sender <sender@example.com>" },
          { name: "Subject", value: options.subject ?? "Re: Project check-in" },
        ],
        ...(options.attachment
          ? {
              parts: [
                {
                  mimeType: "text/plain",
                  body: { data: b64(options.body ?? "Thanks!") },
                },
                {
                  mimeType: "application/pdf",
                  filename: "quote.pdf",
                  body: { attachmentId: "att-1" },
                },
              ],
            }
          : { body: { data: b64(options.body ?? "Thanks!") } }),
      },
    },
  };
  return options.wrap === "raw" ? draft : { response_data: draft };
}
