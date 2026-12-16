// Who may start a space's smoke break. The server and the page both read this.
export function onlyOwnerCanStart(owner: string): string {
  return `Only ${owner} can start a smoke break. It runs on their AI key.`;
}
