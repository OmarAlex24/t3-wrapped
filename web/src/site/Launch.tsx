import { Fragment, useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { buildCommand, buildPrompt, handleFlags, sanitizeHandle } from "./content";

type Status = "idle" | "copied" | "selected";

/** Callers key this by the handle: a changed text is a new button, so "Copied ✓" never outlives what was copied. */
interface CopyButtonProps {
  /** The exact string that reaches the clipboard. */
  text: string;
  label: string;
  /** What the text is, for the screen reader announcement: "Prompt" or "Command". */
  noun: string;
  /** The element showing `text`, selected when the clipboard is unavailable. */
  shown: RefObject<HTMLElement | null>;
}

function CopyButton({ text, label, noun, shown }: CopyButtonProps) {
  const [status, setStatus] = useState<Status>("idle");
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
      await navigator.clipboard.writeText(text);
      settle("copied", 2000);
    } catch {
      // Clipboard access can be denied (insecure context, permissions); select the text instead.
      if (!shown.current) return;
      const range = document.createRange();
      range.selectNodeContents(shown.current);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      settle("selected", 2500);
    }
  };

  return (
    <>
      <button type="button" className={`lp-btn lp-btn-primary lp-copybtn${status === "idle" ? "" : " is-done"}`} onClick={copy}>
        {/* The label keeps the button's width and its name; the status line below announces the result. */}
        <span className="lp-copybtn-label">{label}</span>
        {status === "idle" ? null : <span aria-hidden="true">{status === "copied" ? "Copied ✓" : "Selected"}</span>}
      </button>
      <span className="sr-only" role="status">
        {status === "copied" ? `${noun} copied to clipboard` : null}
        {status === "selected" ? `Clipboard unavailable. The ${noun.toLowerCase()} is selected; press Control C or Command C to copy.` : null}
      </span>
    </>
  );
}

/**
 * The command or prompt, one box per word so a line never breaks inside `--share-url`, with the
 * flags the typed handle added picked out.
 */
function Words({ text, handle }: { text: string; handle: string }) {
  const flags = new Set(handleFlags(handle).split(" "));
  return text.split(" ").map((word, index) => (
    <Fragment key={index}>
      {index > 0 ? " " : null}
      <span className={flags.has(word) ? "lp-word is-flag" : "lp-word"}>{word}</span>
    </Fragment>
  ));
}

const TABS = [
  { id: "prompt", label: "Paste into T3 Code" },
  { id: "command", label: "Run in Terminal" },
] as const;

type TabId = (typeof TABS)[number]["id"];

interface LaunchCardProps {
  handle: string;
  onHandle: (handle: string) => void;
}

/** The hero's call to action: a prompt for a T3 Code thread or a terminal command, personalised by an optional handle. */
export function LaunchCard({ handle, onHandle }: LaunchCardProps) {
  const [tab, setTab] = useState<TabId>("prompt");
  const id = useId();
  const tabs = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});
  const prompt = useRef<HTMLElement>(null);
  const command = useRef<HTMLElement>(null);

  // Tabs follow focus: arrows, Home and End move and activate in one step.
  const onKeyDown = (event: KeyboardEvent) => {
    // Alt and Command with an arrow are the browser's Back and Forward.
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const index = TABS.findIndex((item) => item.id === tab);
    const next =
      event.key === "ArrowRight"
        ? TABS[(index + 1) % TABS.length]
        : event.key === "ArrowLeft"
          ? TABS[(index + TABS.length - 1) % TABS.length]
          : event.key === "Home"
            ? TABS[0]
            : event.key === "End"
              ? TABS[TABS.length - 1]
              : undefined;
    if (!next) return;
    event.preventDefault();
    setTab(next.id);
    tabs.current[next.id]?.focus();
  };

  return (
    <div className="lp-launch">
      <div className="lp-launch-bar">
        <div className="lp-tabs" role="tablist" aria-label="How to make your Wrapped" onKeyDown={onKeyDown}>
          {TABS.map((item) => (
            <button
              key={item.id}
              ref={(node) => {
                tabs.current[item.id] = node;
              }}
              type="button"
              role="tab"
              id={`${id}-tab-${item.id}`}
              className="lp-tab"
              aria-selected={tab === item.id}
              aria-controls={`${id}-panel-${item.id}`}
              tabIndex={tab === item.id ? 0 : -1}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <label className="lp-handle">
          <span className="sr-only">GitHub handle, optional</span>
          <span className="lp-handle-at" aria-hidden="true">
            @
          </span>
          <input
            type="text"
            name="handle"
            value={handle}
            placeholder="your-github-handle"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            onChange={(event) => onHandle(sanitizeHandle(event.target.value))}
          />
        </label>
      </div>

      <div role="tabpanel" id={`${id}-panel-prompt`} aria-labelledby={`${id}-tab-prompt`} className="lp-launch-panel" hidden={tab !== "prompt"}>
        <p className="lp-launch-text">
          <code ref={prompt}><Words text={buildPrompt(handle)} handle={handle} /></code>
        </p>
        <div className="lp-launch-foot">
          <CopyButton key={handle} text={buildPrompt(handle)} label="Copy Prompt for T3 Code" noun="Prompt" shown={prompt} />
          <p className="lp-launch-note">Paste into any T3 Code thread — your agent runs the CLI read-only and embeds your card right in chat.</p>
        </div>
      </div>

      <div role="tabpanel" id={`${id}-panel-command`} aria-labelledby={`${id}-tab-command`} className="lp-launch-panel" hidden={tab !== "command"}>
        <p className="lp-launch-text">
          <span className="lp-cli-prompt" aria-hidden="true">
            $
          </span>
          <code ref={command}><Words text={buildCommand(handle)} handle={handle} /></code>
        </p>
        <div className="lp-launch-foot">
          <CopyButton key={handle} text={buildCommand(handle)} label="Copy Command" noun="Command" shown={command} />
          <p className="lp-launch-note">Needs Node.js 22.13 or newer. Writes a PNG, an HTML story and a JSON summary.</p>
        </div>
      </div>
    </div>
  );
}

/** The same prompt for the closing section. It follows the handle typed in the hero. */
export function PromptBar({ handle }: { handle: string }) {
  const shown = useRef<HTMLElement>(null);
  return (
    <div className="lp-cli">
      <code ref={shown} className="lp-cli-code">
        <Words text={buildPrompt(handle)} handle={handle} />
      </code>
      <CopyButton key={handle} text={buildPrompt(handle)} label="Copy Prompt for T3 Code" noun="Prompt" shown={shown} />
    </div>
  );
}
