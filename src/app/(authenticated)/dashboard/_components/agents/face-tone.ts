// A lighter (amount above 0) or darker (below 0) version of a hex colour,
// mixed towards white or black by up to 1.
export function tone(hex: string, amount: number): string {
  const value = parseInt(hex.slice(1), 16);
  const target = amount > 0 ? 255 : 0;
  const mix = Math.min(1, Math.abs(amount));
  const channels = [16, 8, 0].map((shift) => {
    const channel = (value >> shift) & 255;
    return Math.round(channel + (target - channel) * mix)
      .toString(16)
      .padStart(2, "0");
  });
  return `#${channels.join("")}`;
}
