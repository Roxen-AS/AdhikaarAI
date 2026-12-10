/**
 * Keep model-generated citations bound to the reviewed source list supplied
 * with this answer. This checks reference shape and destination, not whether a
 * source actually supports every nearby claim.
 */
export function sanitizeLegalAnswer(content: string, sourceCount: number): string {
  return content
    // Prevent a generated link from looking like a verified official source.
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1 (unverified link removed)")
    .replace(/\b(?:https?|ftp|mailto):[^\s<>)\]]+/gi, "[unverified web link removed]")
    // A numeric citation is valid only when it names an item returned for this turn.
    .replace(/\[(\d{1,3})\]/g, (marker, rawIndex: string) => {
      const index = Number(rawIndex);
      return index > 0 && index <= sourceCount ? marker : "[unverified source reference]";
    });
}
