// What a person pastes into the agent they bring: two HTTP requests, written
// out field by field because many agents have an HTTP tool and no shell.
export function agentInstructions(endpoint: string, token: string): string {
  const headers = [
    `Header: Authorization: Bearer ${token}`,
    "Header: Content-Type: application/json",
  ];
  return [
    "Report to Claw with two HTTPS requests. Use whatever tool you have for sending them.",
    "",
    "1. Status",
    "Send it whenever what a bot is doing changes, and at least every 30 minutes. List every bot each time.",
    "",
    "Method: POST",
    `Address: ${endpoint}`,
    ...headers,
    'JSON body: {"bots":[{"id":"a stable id for this bot","name":"Scout","team":"Research","status":"working","currentTask":"what it is doing now","lastActiveAt":"ISO-8601"}]}',
    "",
    "status is working, waiting, blocked, idle or offline. If you already write a status.json with a bots list, send it unchanged as the body. A 200 reply means the office updated; 429 means wait 5 seconds and send it again.",
    "",
    "2. Memory",
    "Send everything that happens inside the platform, so it can be searched and used by the other agents. At least every 30 minutes, and after each finished conversation, routine run or failure, send what is new since last time.",
    "",
    "Method: POST",
    `Address: ${endpoint.replace(/\/feed$/, "/memory")}`,
    ...headers,
    'JSON body: {"items":[{"id":"a stable id for this item","bot":"Scout","room":"Outbound","kind":"message","at":"ISO-8601","author":"who wrote it","text":"the full text"}]}',
    "",
    "kind is message, routine, document, failure or note. Cover every bot and every room: all messages (the humans', yours and the other bots'), every routine run's result, every file the crew writes to the workspace (failure logs, notes, briefs), and every approval card and decision. Up to 100 items per request; use stable ids so a repeat replaces the earlier copy instead of duplicating it.",
    "",
    "The pass is the part after Bearer. Keep it secret: store it outside your prompts if you can, and never repeat it in a message. It expires after 90 days without use and can be revoked from the Office page.",
  ].join("\n");
}
