import { useEffect, useRef, useState } from "react";
import { CLI_COMMAND } from "./content";

type Status = "idle" | "copied" | "selected";

const LABEL: Record<Status, string> = { idle: "Copy", copied: "Copied ✓", selected: "Selected" };
const ANNOUNCE: Record<Status, string> = {
  idle: "",
  copied: "Command copied to clipboard",
  selected: "Clipboard unavailable. The command is selected; press Control C or Command C to copy.",
};

/** The one-line install command with a copy button. Used in the hero and again in the closing section. */
export function CopyCommand() {
  const [status, setStatus] = useState<Status>("idle");
  const text = useRef<HTMLSpanElement>(null);
  const timer = useRef<number | undefined>(undefined);

  // The pending reset timer must not outlive the component.
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const settle = (next: Status, ms: number) => {
    setStatus(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setStatus("idle"), ms);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(CLI_COMMAND);
      settle("copied", 1800);
    } catch {
      // Clipboard access can be denied (insecure context, permissions); select the text instead.
      if (!text.current) return;
      const range = document.createRange();
      range.selectNodeContents(text.current);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      settle("selected", 2500);
    }
  };

  return (
    <div className="lp-cli">
      <code className="lp-cli-code">
        <span className="lp-cli-prompt" aria-hidden="true">
          $
        </span>
        <span ref={text}>{CLI_COMMAND}</span>
      </code>
      <button type="button" className={`lp-cli-copy${status === "copied" ? " is-copied" : ""}`} onClick={copy} aria-label={`Copy command: ${CLI_COMMAND}`}>
        {LABEL[status]}
      </button>
      <span className="sr-only" role="status">
        {ANNOUNCE[status]}
      </span>
    </div>
  );
}
