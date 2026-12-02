import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { DISCLAIMER, type WrappedData } from "../../src/contract";
import { WrappedDataError, decodeShare, validateWrappedData } from "../../src/core/share";
import demoJson from "../../fixtures/demo-2026.json";
import { cardDataUrl } from "./card-image";
import { Mark } from "./Mark";
import { Story, themeVars } from "./story/Story";
import { getTheme } from "../../src/render/index";

const demo = demoJson as unknown as WrappedData;
const REPO_URL = "https://github.com/OmarAlex24/t3-wrapped";
const COMMAND = "npx t3-wrapped";
const MAX_FILE_BYTES = 5 * 1024 * 1024;

type Source = "demo" | "file" | "link";

interface Problem {
  where: "link" | "file";
  message: string;
  /** Validator detail, shown quietly for files. Codec internals of a broken link are not useful. */
  detail?: string;
}

function readShareHash(): { data: WrappedData } | { error: Problem } | null {
  const hash = window.location.hash;
  if (!hash.startsWith("#data=")) return null;
  try {
    return { data: decodeShare(hash) };
  } catch {
    return {
      error: { where: "link", message: "This share link looks broken or incomplete. Ask for a fresh link, or open the JSON file instead." },
    };
  }
}

function Alert({ problem, onDismiss }: { problem: Problem; onDismiss: () => void }) {
  return (
    <div className="alert" role="alert">
      <strong>Couldn't open that.</strong>
      <span>{problem.message}</span>
      {problem.detail ? <span className="alert__detail">{problem.detail}</span> : null}
      <button type="button" className="link-btn" onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  );
}

export function App() {
  const [initial] = useState(readShareHash);
  const [story, setStory] = useState<{ data: WrappedData; source: Source } | null>(
    initial && "data" in initial ? { data: initial.data, source: "link" } : null,
  );
  const [error, setError] = useState<Problem | null>(initial && "error" in initial ? initial.error : null);
  const opener = useRef<HTMLElement | null>(null);

  // The share link can change while the page is open (pasting a new link into the address bar).
  useEffect(() => {
    const onHash = () => {
      const result = readShareHash();
      if (!result) return;
      if ("data" in result) {
        setError(null);
        setStory({ data: result.data, source: "link" });
      } else {
        setStory(null);
        setError(result.error);
      }
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const open = (data: WrappedData, source: Source) => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setError(null);
    setStory({ data, source });
  };

  const close = () => {
    if (story?.source === "link") history.replaceState(null, "", window.location.pathname + window.location.search);
    setStory(null);
    // The page is inert until the overlay unmounts, so focus can only return after that commit.
    requestAnimationFrame(() => opener.current?.focus());
  };

  return (
    <>
      <div className="site" style={themeVars(getTheme("neon"))} aria-hidden={story ? true : undefined} inert={story ? true : undefined}>
        <header className="nav">
          <a className="nav__brand" href="./" aria-label="t3-wrapped home">
            <Mark size={30} />
            <span>t3-wrapped</span>
          </a>
          <a className="nav__link" href={REPO_URL} target="_blank" rel="noreferrer">
            GitHub ↗
          </a>
        </header>

        <main>
          <section className="hero">
            <div className="hero__copy">
              <p className="eyebrow">Unofficial · Open source · Year in Review</p>
              <h1 className="hero__title">
                Your <span className="hl hl--0">Year</span> in <span className="hl hl--1">T3&nbsp;Code</span>, <span className="hl hl--4">Wrapped.</span>
              </h1>
              <p className="hero__lede">
                Agent runs, commits, streaks, subagent swarms, tokens and your ride-or-die models, turned into a story and a card worth posting.
                Computed on your machine from your local T3 Code data and Git history.
              </p>
              {error?.where === "link" ? <Alert problem={error} onDismiss={() => setError(null)} /> : null}
              <CopyCommand />
              <div className="hero__actions">
                <button type="button" className="btn btn--primary btn--lg" onClick={() => open(demo, "demo")}>
                  ▶ Try Live Demo
                </button>
                <a className="btn btn--ghost btn--lg" href="#how">
                  How it works
                </a>
              </div>
            </div>
            <div className="hero__card">
              <img src={cardDataUrl(demo, { theme: "neon", format: "story" })} alt="Example t3-wrapped card for a demo user" width={1080} height={1920} />
            </div>
          </section>

          <section className="drop-section" aria-labelledby="drop-title">
            <h2 id="drop-title" className="section-title">
              Already ran it?
            </h2>
            {error?.where === "file" ? <Alert problem={error} onDismiss={() => setError(null)} /> : null}
            <Dropzone onData={(data) => open(data, "file")} onError={setError} />
          </section>

          <section id="how" className="how" aria-labelledby="how-title">
            <h2 id="how-title" className="section-title">
              How it works
            </h2>
            <div className="bento">
              <article className="tile tile--0">
                <span className="tile__num">01</span>
                <h3>Run one command</h3>
                <p>
                  <code>{COMMAND}</code> reads your T3 Code data and Git history, read-only. Wiped <code>~/.t3/userdata</code>? Still works.
                </p>
              </article>
              <article className="tile tile--1">
                <span className="tile__num">02</span>
                <h3>Get your Wrapped</h3>
                <p>A shareable PNG card, an interactive story you can open offline, and a small JSON summary.</p>
              </article>
              <article className="tile tile--4">
                <span className="tile__num">03</span>
                <h3>Share if you want</h3>
                <p>Post the card, or send a link that carries the summary inside the URL fragment. Servers never see it.</p>
              </article>
            </div>
            <div className="private">
              <h3>What stays private</h3>
              <ul>
                <li>
                  <strong>Aggregates only.</strong> Counts, streaks and shares. Never message text, prompts, code, commit messages, file paths or thread titles.
                </li>
                <li>
                  <strong>Nothing leaves your machine</strong> unless you choose to share the card, the file or a link.
                </li>
                <li>
                  <strong>This site has no backend.</strong> Dropped files are read in your browser, and there are no analytics or trackers.
                </li>
                <li>
                  <strong>Your call on the details.</strong> <code>--private</code> replaces project and repo names, <code>--no-cost</code> removes
                  every dollar figure.
                </li>
                <li>
                  <strong>Git, on your terms.</strong> <code>--repos &lt;dir&gt;</code> picks where to look for repositories, <code>--no-git</code>{" "}
                  leaves Git out entirely.
                </li>
              </ul>
            </div>
          </section>
        </main>

        <footer className="footer">
          <div className="footer__brand">
            <Mark size={26} />
            <span>t3-wrapped</span>
          </div>
          <p className="footer__disclaimer">{DISCLAIMER}</p>
          <p className="footer__links">
            <a href={REPO_URL} target="_blank" rel="noreferrer">
              Source on GitHub
            </a>
            <span aria-hidden="true"> · </span>
            <span>MIT licensed</span>
          </p>
        </footer>
      </div>

      {story ? (
        <div className="story-overlay" role="dialog" aria-modal="true" aria-label="Your Wrapped story">
          <Story key={story.source + String(story.data.generatedAt)} data={story.data} onClose={close} />
        </div>
      ) : null}
    </>
  );
}

function CopyCommand() {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(COMMAND);
    } catch {
      // Clipboard access can be denied (insecure context, permissions); fall back to a selection.
      const range = document.createRange();
      const node = document.getElementById("command-text");
      if (!node) return;
      range.selectNodeContents(node);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
      return;
    }
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1800);
  };
  return (
    <div className="terminal">
      <div className="terminal__bar" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
      <div className="terminal__body">
        <code>
          <span className="terminal__prompt" aria-hidden="true">
            $
          </span>{" "}
          <span id="command-text">{COMMAND}</span>
        </code>
        <button type="button" className={`copy${copied ? " is-copied" : ""}`} onClick={copy} aria-label={copied ? "Copied" : `Copy ${COMMAND}`}>
          {copied ? "Copied ✓" : "Copy"}
        </button>
      </div>
      <span className="sr-only" aria-live="polite">
        {copied ? "Command copied to clipboard" : ""}
      </span>
    </div>
  );
}

function Dropzone({ onData, onError }: { onData: (data: WrappedData) => void; onError: (problem: Problem) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);

  const read = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      onError({ where: "file", message: `${file.name} is too large to be a t3-wrapped summary.` });
      return;
    }
    setBusy(true);
    try {
      let parsed: unknown;
      try {
        parsed = JSON.parse(await file.text());
      } catch {
        onError({ where: "file", message: `${file.name} isn't valid JSON. Drop the t3-wrapped-<year>.json file the CLI wrote.` });
        return;
      }
      try {
        onData(validateWrappedData(parsed));
      } catch (error) {
        onError({
          where: "file",
          message: `${file.name} doesn't look like a t3-wrapped summary.`,
          detail: error instanceof WrappedDataError ? error.message : undefined,
        });
      }
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    void read(event.dataTransfer.files[0]);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      input.current?.click();
    }
  };

  return (
    <div
      className={`dropzone${over ? " is-over" : ""}`}
      role="button"
      tabIndex={0}
      aria-describedby="drop-help"
      onClick={() => input.current?.click()}
      onKeyDown={onKeyDown}
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
    >
      <input ref={input} type="file" accept=".json,application/json" hidden onChange={(event) => void read(event.target.files?.[0])} />
      <span className="dropzone__icon" aria-hidden="true">
        ⇣
      </span>
      <span className="dropzone__title">{busy ? "Reading…" : <>Drop your <code>t3-wrapped.json</code></>}</span>
      <span id="drop-help" className="dropzone__help">
        or click to browse. The file is read locally in your browser and never uploaded.
      </span>
    </div>
  );
}
