export type ClipboardCopyResult = "copied" | "fallback" | "unavailable";

/**
 * Copy text without assuming the async Clipboard API is available.
 *
 * Embedded previews, insecure contexts and some browsers expose
 * `navigator.clipboard` but reject `writeText()` (or do not expose it at all).
 * In those cases we fall back to the legacy selection/copy command. The caller
 * still receives an explicit unavailable result when both paths fail so the UI
 * can offer manual copying instead of throwing.
 */
export async function copyTextToClipboard(text: string): Promise<ClipboardCopyResult> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return "copied";
    } catch {
      // Permission policies in iframes and older browsers can reject the API.
    }
  }

  if (typeof document === "undefined" || typeof document.execCommand !== "function") {
    return "unavailable";
  }

  const activeElement = document.activeElement as HTMLElement | null;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "0";
  textarea.style.left = "0";
  textarea.style.opacity = "0";
  textarea.style.pointerEvents = "none";

  document.body.appendChild(textarea);
  try {
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return document.execCommand("copy") ? "fallback" : "unavailable";
  } catch {
    return "unavailable";
  } finally {
    textarea.remove();
    activeElement?.focus?.();
  }
}
