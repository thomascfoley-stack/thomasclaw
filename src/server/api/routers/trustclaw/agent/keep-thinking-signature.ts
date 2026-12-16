import type { ProviderMetadata, StreamTextTransform, ToolSet } from "ai";

// Claude signs its thinking with a last piece that has no text, and
// smoothStream drops pieces without text. Claude then gets its tool results
// back without the thinking that led to them. Putting the signature on the end
// marker as well, which smoothStream passes on, keeps it.
export function keepThinkingSignature<
  TOOLS extends ToolSet,
>(): StreamTextTransform<TOOLS> {
  return () => {
    let signature: ProviderMetadata | undefined;
    return new TransformStream({
      transform(chunk, controller) {
        if (chunk.type === "reasoning-start") signature = undefined;
        if (chunk.type === "reasoning-delta") {
          signature = chunk.providerMetadata ?? signature;
        }
        controller.enqueue(
          chunk.type === "reasoning-end"
            ? {
                ...chunk,
                providerMetadata: chunk.providerMetadata ?? signature,
              }
            : chunk,
        );
      },
    });
  };
}
