import { Fragment, Suspense, lazy, useEffect, useRef, useState, type CSSProperties } from "react";
import { DISCLAIMER, type ThemeId, type WrappedData } from "../../src/contract";
import { formatCompact, formatInt } from "../../src/core/format";
import { decodeShare } from "../../src/core/share";
import { Mark } from "./Mark";
import { CLI_COMMAND, DEFAULT_PREVIEW, DEMO, DEMO_FILES, DEMO_STDOUT, FAQ, REPO, REPO_URL, previewShowsCost, type Preview } from "./site/content";
import { Alert, Dropzone, type Problem } from "./site/Dropzone";
import { LaunchCard, PromptBar } from "./site/Launch";
import { ArrowOut, Check, GitHubIcon, Play } from "./site/icons";

// The card renderer, its fonts and the story player load after first paint.
const Showcase = lazy(() => import("./site/Showcase").then((module) => ({ default: module.Showcase })));
const Story = lazy(() => import("./story/Story").then((module) => ({ default: module.Story })));

type Source = "demo" | "file" | "link";

interface OpenStory {
  /** Distinguishes one opening from the next, so a new report never inherits the last one's slide. */
  id: number;
  data: WrappedData;
  source: Source;
  theme?: ThemeId;
  showCost?: boolean;
}

const LINK_PROBLEM: Problem = {
  where: "link",
  message: "This share link is broken or incomplete. Ask for a fresh link, or open the JSON file below.",
};

function readShareHash(): { data: WrappedData } | { error: Problem } | null {
  const hash = window.location.hash;
  if (!hash.startsWith("#data=")) return null;
  try {
    return { data: decodeShare(hash) };
  } catch {
    return { error: LINK_PROBLEM };
  }
}

/** Backtick spans in FAQ copy are code. */
function withCode(text: string) {
  return text.split("`").map((part, index) => (index % 2 ? <code key={index}>{part}</code> : <Fragment key={index}>{part}</Fragment>));
}

function clearShareHash() {
  if (window.location.hash.startsWith("#data=")) history.replaceState(null, "", window.location.pathname + window.location.search);
}

/** Delay for the one-shot entrance of a `data-rise` element. */
function rise(ms: number): CSSProperties {
  return { "--d": `${ms}ms` } as CSSProperties;
}

const demo = DEMO.hybrid;
const git = demo.git;

const SOURCES = [
  { name: "statev2.sqlite", role: "Agent runs, hours on the clock, shell commands, worktrees and autonomy", status: "Read-only" },
  { name: "state.sqlite", role: "Turns from before the v2 database, on days without runs", status: "Legacy" },
  { name: "usage-scan-cache", role: "Token totals, cache hits and what they would cost", status: "Deduped" },
  { name: "Local Git repos", role: "Your commits, lines changed and languages", status: "By SHA" },
];

const RESILIENT = [
  { lead: "Read-only SQLite.", rest: "Aggregate queries only. Nothing is copied or written." },
  { lead: "Worktree and SHA dedupe.", rest: "A commit counts once across every clone." },
  { lead: "Transcript fallback.", rest: "Recovers tokens from Claude and Codex session logs." },
  { lead: "Multi-machine merge.", rest: <>Repeat <code>--data-dir</code>; shared usage counts once.</> },
];

const LOCAL = [
  { lead: "Zero uploads.", rest: <>This site has no backend or analytics. The CLI is offline unless you pass <code>--avatar github:</code>.</> },
  { lead: "Aggregates only.", rest: <>Prompts and code never reach the output. <code>--private</code> hides names.</> },
  { lead: "Fragment share links.", rest: <><code>--share-url</code> keeps the summary after the <code>#</code>, which browsers never send.</> },
  { lead: "MIT licensed.", rest: "The CLI, the renderer and this site are on GitHub." },
];

export function App() {
  const [initial] = useState(readShareHash);
  const [story, setStory] = useState<OpenStory | null>(initial && "data" in initial ? { id: 0, data: initial.data, source: "link" } : null);
  const [error, setError] = useState<Problem | null>(initial && "error" in initial ? initial.error : null);
  const [preview, setPreview] = useState<Preview>(DEFAULT_PREVIEW);
  const [handle, setHandle] = useState("");
  const [scrolled, setScrolled] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const opened = useRef(0);
  const demoButton = useRef<HTMLButtonElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);

  // The share link can change while the page is open (pasting a new link into the address bar).
  useEffect(() => {
    const onHash = () => {
      const result = readShareHash();
      if (!result) return;
      if ("data" in result) {
        setError(null);
        setStory({ id: (opened.current += 1), data: result.data, source: "link" });
      } else {
        setStory(null);
        setError(result.error);
      }
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // The nav gains its hairline once the page has scrolled; an observer avoids a scroll listener.
  useEffect(() => {
    const node = sentinel.current;
    if (!node) return;
    const observer = new IntersectionObserver(([entry]) => setScrolled(entry ? !entry.isIntersecting : false));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const open = (next: Omit<OpenStory, "id">) => {
    // A file dropped with nothing focused leaves the body active, which cannot take focus back.
    const active = document.activeElement;
    opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
    setError(null);
    setStory({ ...next, id: (opened.current += 1) });
  };
  const openDemo = () => open({ data: DEMO[preview.mode], source: "demo", theme: preview.theme, showCost: previewShowsCost(preview) });

  const close = () => {
    if (story?.source === "link") clearShareHash();
    setStory(null);
    // The page is inert until the overlay unmounts, so focus can only return after that commit.
    requestAnimationFrame(() => (opener.current?.isConnected ? opener.current : demoButton.current)?.focus());
  };

  const dismiss = () => {
    if (error?.where === "link") clearShareHash();
    setError(null);
  };

  return (
    <>
      <div className="lp" aria-hidden={story ? true : undefined} inert={story ? true : undefined}>
        <a className="lp-skip" href="#main">
          Skip to content
        </a>
        <div ref={sentinel} className="lp-sentinel" aria-hidden="true" />
        <header className={`lp-nav${scrolled ? " is-scrolled" : ""}`}>
          <nav className="lp-nav-inner" aria-label="Primary">
            <a className="lp-brand" href="./" aria-label="t3-wrapped home">
              <Mark size={22} />
              <span>t3-wrapped</span>
            </a>
            <div className="lp-nav-right">
              <a className="lp-nav-link lp-nav-wide" href="#how">
                How it works
              </a>
              <a className="lp-nav-link lp-nav-wide" href="#privacy">
                Privacy
              </a>
              <button type="button" className="lp-nav-link" onClick={openDemo}>
                Live demo
              </button>
              <a className="lp-repo" href={REPO_URL} target="_blank" rel="noreferrer" aria-label={`${REPO} on GitHub`}>
                <GitHubIcon />
                <span>{REPO}</span>
              </a>
            </div>
          </nav>
        </header>

        <main id="main" tabIndex={-1}>
          <section className="lp-hero">
            <div className="lp-hero-grid" aria-hidden="true" />
            <div className="lp-container lp-hero-inner">
              <p className="lp-pill" data-rise>
                <i className="lp-pill-dot" aria-hidden="true" />
                <span>Unofficial</span>
                <span className="lp-pill-wide">{demo.period.label} year in review</span>
                <span>100% local</span>
              </p>
              <h1 className="lp-display lp-hero-title">
                <span data-rise style={rise(60)}>
                  Your year in T3 Code,
                </span>
                <br />
                <span data-rise style={rise(150)}>
                  wrapped.
                </span>
              </h1>
              <p className="lp-hero-sub" data-rise style={rise(260)}>
                One command reads your local T3 Code database, usage cache and Git repos, then writes a shareable card and an interactive story.
                Nothing is uploaded.
              </p>

              {error?.where === "link" ? <Alert problem={error} onDismiss={dismiss} /> : null}

              <div className="lp-hero-actions" data-rise style={rise(350)}>
                <LaunchCard handle={handle} onHandle={setHandle} />
                <div className="lp-hero-buttons">
                  <button ref={demoButton} type="button" className="lp-btn lp-btn-ghost" onClick={openDemo}>
                    <Play />
                    Try Live Demo
                  </button>
                  <a className="lp-source" href={REPO_URL} target="_blank" rel="noreferrer">
                    <GitHubIcon />
                    <span>View on GitHub</span>
                    <ArrowOut />
                  </a>
                </div>
              </div>

              {/* The rise wrapper is separate so the entrance transform never touches the stage layout. */}
              <div data-rise style={rise(460)}>
                <Suspense fallback={<div className="lp-stage lp-stage-pending" />}>
                  <Showcase preview={preview} onChange={setPreview} onPlay={openDemo} />
                </Suspense>
              </div>
            </div>
          </section>

          <section id="how" className="lp-section">
            <div className="lp-container lp-split">
              <div className="lp-sources">
                <div className="lp-tile lp-sources-card">
                  <div className="lp-sources-head">
                    <span className="lp-eyebrow">Local sources</span>
                    <span className="lp-sources-count">4 merged</span>
                  </div>
                  <ul className="lp-sources-list">
                    {SOURCES.map((source) => (
                      <li key={source.name}>
                        <span className="lp-status-dot" aria-hidden="true" />
                        <code>{source.name}</code>
                        <span className="lp-sources-role">{source.role}</span>
                        <span className="lp-sources-status">{source.status}</span>
                      </li>
                    ))}
                  </ul>
                  {git ? (
                    <p className="lp-sources-foot">
                      <span className="lp-add">+{formatCompact(git.linesAdded)}</span> <span className="lp-del">−{formatCompact(git.linesDeleted)}</span>
                      <span>{formatInt(git.activeRepos)} repos</span>
                      <span>{formatInt(demo.activity.activeDays)} active days</span>
                    </p>
                  ) : null}
                </div>
                <div className="lp-trail" aria-hidden="true">
                  <i />
                  <b />
                  <i />
                </div>
                <div className="lp-merged">
                  <p className="lp-merged-chip">
                    <span>{formatInt(demo.activity.runs)} runs</span>
                    {demo.ops && demo.ops.agentHours > 0 ? <span>{formatInt(Math.round(demo.ops.agentHours))} agent hours</span> : null}
                    {git ? <span>{formatInt(git.commits)} commits</span> : null}
                    {demo.tokens ? <span>{formatCompact(demo.tokens.total)} tokens</span> : null}
                  </p>
                  <p className="lp-fallback">
                    <span className="lp-fallback-dot" aria-hidden="true" />
                    Wiped your database? It falls back to Git and provider transcripts.
                  </p>
                </div>
              </div>

              <div className="lp-copy">
                <p className="lp-eyebrow">How it works</p>
                <h2 className="lp-h2">
                  Every run, token and commit. <br className="lp-wide-br" />
                  Even after a wiped database.
                </h2>
                <p className="lp-lede">
                  t3-wrapped merges your T3 Code databases, usage cache and local Git history into one timeline, without counting migrated history or
                  worktrees twice. The numbers shown are the sample year.
                </p>
                <ul className="lp-checklist">
                  {RESILIENT.map((point) => (
                    <li key={point.lead}>
                      <Check />
                      <span>
                        <strong>{point.lead}</strong> {point.rest}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </section>

          <section id="privacy" className="lp-section">
            <div className="lp-container">
              <div className="lp-head-center">
                <p className="lp-eyebrow">Open and local</p>
                <h2 className="lp-h2">
                  Computed on your machine. <br className="lp-wide-br" />
                  Nothing uploaded.
                </h2>
              </div>
              <div className="lp-open-grid">
                <div className="lp-tile lp-term">
                  <div className="lp-term-head">
                    <span className="lp-dots" aria-hidden="true">
                      <i />
                      <i />
                      <i />
                    </span>
                    <span className="lp-term-title">~</span>
                  </div>
                  <pre className="lp-term-body" role="region" tabIndex={0} aria-label="Output of the demo command">
                    <span className="lp-term-line">
                      <span className="lp-term-prompt">$</span> {CLI_COMMAND.replace("--open", "--demo --open")}
                    </span>
                    {DEMO_STDOUT.map((line, index) => (
                      <span key={index} className={`lp-term-line${index === 0 ? " is-title" : " is-dim"}`}>
                        {line || " "}
                      </span>
                    ))}
                    <span className="lp-term-line"> </span>
                    {DEMO_FILES.map((line) => (
                      <span key={line} className="lp-term-line">
                        <span className="lp-term-ok">{line.slice(0, 5)}</span>
                        {line.slice(5)}
                      </span>
                    ))}
                  </pre>
                </div>

                <div className="lp-tile lp-pitch">
                  <ul className="lp-pitch-list">
                    {LOCAL.map((point) => (
                      <li key={point.lead}>
                        <Check size={13} />
                        <span>
                          <strong>{point.lead}</strong> {point.rest}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <div className="lp-pitch-drop">
                    <p className="lp-eyebrow">Already ran it?</p>
                    {error?.where === "file" ? <Alert problem={error} onDismiss={dismiss} /> : null}
                    <Dropzone onData={(data) => open({ data, source: "file" })} onError={setError} />
                  </div>
                </div>
              </div>
            </div>
          </section>

          <section id="faq" className="lp-section">
            <div className="lp-container lp-faq">
              <div>
                <p className="lp-eyebrow">FAQ</p>
                <h2 className="lp-h2">Before you run it.</h2>
              </div>
              <div className="lp-faq-list">
                {FAQ.map((item) => (
                  <details key={item.question} className="lp-faq-item">
                    <summary>
                      <h3>{item.question}</h3>
                    </summary>
                    <p>{withCode(item.answer)}</p>
                  </details>
                ))}
              </div>
            </div>
          </section>

          <section className="lp-section lp-cta">
            <div className="lp-container">
              <h2 className="lp-display lp-cta-title">Ready to see your year?</h2>
              <div className="lp-cta-cli">
                <PromptBar handle={handle} />
              </div>
              <div className="lp-cta-actions">
                <button type="button" className="lp-btn lp-btn-ghost" onClick={openDemo}>
                  <Play />
                  Try Live Demo
                </button>
                <a className="lp-btn lp-btn-ghost" href={REPO_URL} target="_blank" rel="noreferrer">
                  <GitHubIcon />
                  View on GitHub
                  <ArrowOut />
                </a>
              </div>
            </div>
          </section>
        </main>

        <footer className="lp-footer">
          <div className="lp-footer-inner">
            <div className="lp-footer-brand">
              <Mark size={20} />
              <span>t3-wrapped.com</span>
            </div>
            <div className="lp-footer-links">
              <a href={`${REPO_URL}/blob/main/LICENSE`} target="_blank" rel="noreferrer">
                MIT License
              </a>
              <a href={REPO_URL} target="_blank" rel="noreferrer">
                GitHub
              </a>
            </div>
            <p className="lp-disclaimer">{DISCLAIMER}</p>
          </div>
        </footer>
      </div>

      {story ? (
        <div className="story-overlay" role="dialog" aria-modal="true" aria-label="Your Wrapped story">
          <Suspense fallback={null}>
            <Story
              key={story.id}
              data={story.data}
              initialTheme={story.theme}
              initialShowCost={story.showCost}
              closeLabel="Back to t3-wrapped.com"
              onClose={close}
            />
          </Suspense>
        </div>
      ) : null}
    </>
  );
}
