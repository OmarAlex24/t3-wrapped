import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from "react";
import { CARD_FORMATS, CARD_SIZES, DEFAULT_CARD_OPTIONS, DISCLAIMER, SITE_URL, THEME_IDS, type CardFormat, type ThemeId, type WrappedData } from "../../../src/contract";
import { buildCardModel, getTheme, signaturePalette, type Theme } from "../../../src/render/index";
import { FONT_FACES } from "../../../src/render/text";
import { cardDataUrl, cardFileName, cardPngBlob, downloadBlob } from "../card-image";
import { Mark } from "../Mark";
import { useReducedMotion } from "./hooks";
import { buildSlides } from "./slides";

const SLIDE_MS = 7000;
const HOLD_MS = 220;

/** Theme palette as CSS custom properties, so CSS never hard-codes a theme. */
export function themeVars(theme: Theme): CSSProperties {
  const vars: Record<string, string> = {
    "--bg": theme.bg,
    "--text": theme.text,
    "--muted": theme.muted,
    "--surface": theme.surface,
    "--border": theme.surfaceBorder,
    "--frame": theme.frame,
    "--paper": theme.paper,
    "--ink-dot": theme.inkDot,
    "--badge": theme.badgeFill,
    "--badge-ink": theme.badgeInk,
    "--accent": theme.powerAccent,
    "--display": `"${FONT_FACES[theme.display].family}", ${theme.display.startsWith("mono") ? "ui-monospace, monospace" : "system-ui, sans-serif"}`,
    "--display-weight": String(FONT_FACES[theme.display].weight),
  };
  theme.tiles.forEach((tile, i) => {
    vars[`--t${i}`] = tile.fillTo ? `linear-gradient(135deg, ${tile.fill}, ${tile.fillTo})` : tile.fill;
    vars[`--t${i}-solid`] = tile.fill;
    vars[`--i${i}`] = tile.ink;
    vars[`--s${i}`] = tile.sub;
    vars[`--m${i}`] = tile.mark;
    vars[`--p${i}`] = tile.peak;
    vars[`--b${i}`] = tile.border ?? "transparent";
  });
  theme.series.forEach((color, i) => (vars[`--c${i}`] = color));
  return vars as CSSProperties;
}

interface StoryProps {
  data: WrappedData;
  initialTheme?: ThemeId;
  /** Start with dollar figures hidden. They can only show when the report has cost data. */
  initialShowCost?: boolean;
  /** Text for a back button that replaces the brand, for hosts that have a page to go back to. */
  closeLabel?: string;
  onClose?: () => void;
}

export function Story({ data, initialTheme = DEFAULT_CARD_OPTIONS.theme, initialShowCost = true, closeLabel, onClose }: StoryProps) {
  const slides = useMemo(() => buildSlides(data), [data]);
  const total = slides.length + 1;
  const [index, setIndex] = useState(0);
  const [direction, setDirection] = useState<1 | -1>(1);
  const [themeId, setThemeId] = useState<ThemeId>(initialTheme);
  const hasCost = Boolean(data.cost) && !data.privacy?.costHidden;
  const [showCost, setShowCost] = useState(hasCost && initialShowCost);
  const [userPaused, setUserPaused] = useState(false);
  const [holding, setHolding] = useState(false);
  const [hidden, setHidden] = useState(false);
  const reduced = useReducedMotion();
  const rootRef = useRef<HTMLDivElement>(null);
  const holdTimer = useRef<number | undefined>(undefined);
  const suppressClick = useRef(false);

  const theme = getTheme(themeId);
  const model = useMemo(() => buildCardModel(data, { showCost }), [data, showCost]);
  const isFinale = index === total - 1;
  const autoAdvance = !reduced && !isFinale;
  const paused = userPaused || holding || hidden;

  const go = (next: number) => {
    const clamped = Math.max(0, Math.min(total - 1, next));
    if (clamped === index) return;
    setDirection(clamped > index ? 1 : -1);
    setIndex(clamped);
  };

  // Keyboard navigation and pausing while the tab is hidden are subscriptions to the window.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target as HTMLElement | null;
      const onControl = target?.closest("button, a, input, select, textarea");
      if (event.key === "ArrowRight" || (event.key === " " && !onControl)) {
        event.preventDefault();
        go(index + 1);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        go(index - 1);
      } else if (event.key === "Escape" && onClose) {
        onClose();
      }
    };
    const onVisibility = () => setHidden(document.hidden);
    window.addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  });

  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true });
  }, []);

  const isControl = (target: EventTarget | null) => target instanceof Element && Boolean(target.closest("button, a, input, [data-no-nav]"));

  const onPointerDown = (event: PointerEvent) => {
    if (isControl(event.target) || event.button !== 0) return;
    window.clearTimeout(holdTimer.current);
    holdTimer.current = window.setTimeout(() => {
      setHolding(true);
      suppressClick.current = true;
    }, HOLD_MS);
  };
  const endHold = () => {
    window.clearTimeout(holdTimer.current);
    setHolding(false);
  };
  const onClick = (event: MouseEvent) => {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    if (isControl(event.target)) return;
    const rect = event.currentTarget.getBoundingClientRect();
    go(event.clientX - rect.left < rect.width * 0.3 ? index - 1 : index + 1);
  };

  const slide = slides[index];
  const tone = slide?.tone ?? null;
  const slideStyle: CSSProperties =
    tone === null
      ? {}
      : ({
          background: `var(--t${tone})`,
          color: `var(--i${tone})`,
          "--sub": `var(--s${tone})`,
          "--mark": `var(--m${tone})`,
          "--peak": `var(--p${tone})`,
          "--edge": `var(--b${tone})`,
        } as CSSProperties);

  const stageStyle = { "--chrome": tone === null ? "var(--text)" : `var(--i${tone})` } as CSSProperties;

  return (
    <div
      className={`story theme-${themeId}${signaturePalette(themeId) ? " theme-datasheet" : ""}`}
      style={themeVars(theme)}
      ref={rootRef}
      tabIndex={-1}
      role="region"
      aria-roledescription="story"
      aria-label={`${model.periodLabel} in T3 Code for @${model.handle}`}
    >
      <div className="story__stage" style={stageStyle}>
        <div className="story__progress" aria-hidden="true">
          {Array.from({ length: total }, (_, i) => (
            <span className="seg" key={i}>
              <span
                key={i === index ? `active-${index}` : "idle"}
                className={`seg__fill${i < index ? " is-done" : ""}${i === index ? (autoAdvance ? " is-running" : " is-done") : ""}`}
                style={i === index && autoAdvance ? { animationDuration: `${SLIDE_MS}ms`, animationPlayState: paused ? "paused" : "running" } : undefined}
                onAnimationEnd={i === index && autoAdvance ? () => go(index + 1) : undefined}
              />
            </span>
          ))}
        </div>
        <div className="story__chrome" data-no-nav>
          {onClose && closeLabel ? (
            <button type="button" className="story__back" onClick={onClose}>
              <span aria-hidden="true">←</span> {closeLabel}
            </button>
          ) : (
            <span className="story__brand">
              <Mark size={22} />
              t3-wrapped
            </span>
          )}
          <span className="story__buttons">
            {autoAdvance ? (
              <button type="button" className="icon-btn" onClick={() => setUserPaused((p) => !p)} aria-label={userPaused ? "Play" : "Pause"}>
                {userPaused ? "▶" : "❚❚"}
              </button>
            ) : null}
            {onClose ? (
              <button type="button" className="icon-btn" onClick={onClose} aria-label="Close story">
                ✕
              </button>
            ) : null}
          </span>
        </div>
        <p className="sr-only" aria-live="polite">
          Slide {index + 1} of {total}
        </p>
        <div
          className="story__viewport"
          onClick={onClick}
          onPointerDown={onPointerDown}
          onPointerUp={endHold}
          onPointerCancel={endHold}
          onPointerLeave={endHold}
        >
          <section
            key={index}
            className={`slide slide--${slide?.id ?? "finale"} ${direction > 0 ? "enter-next" : "enter-prev"}${tone === null ? "" : " slide--tile"}`}
            style={slideStyle}
          >
            {slide ? (
              slide.render({ data, model, showCost, theme, font: theme.numbers })
            ) : (
              <Finale
                data={data}
                themeId={themeId}
                setThemeId={setThemeId}
                showCost={showCost}
                setShowCost={hasCost ? setShowCost : null}
                onReplay={() => go(0)}
              />
            )}
          </section>
          {index > 0 ? <span className="nav-hint nav-hint--prev" aria-hidden="true" /> : null}
        </div>
        <div className="story__keys" data-no-nav>
          <button type="button" className="icon-btn" onClick={() => go(index - 1)} disabled={index === 0} aria-label="Previous slide">
            ←
          </button>
          <button type="button" className="icon-btn" onClick={() => go(index + 1)} disabled={isFinale} aria-label="Next slide">
            →
          </button>
        </div>
      </div>
    </div>
  );
}

const FORMAT_RATIOS: Record<CardFormat, string> = { story: "9:16", square: "1:1", landscape: "16:9" };
const FORMAT_NAMES: Record<CardFormat, string> = { story: "Story, 9:16", square: "Square, 1:1", landscape: "Landscape, 16:9 for X and Discord" };

interface FinaleProps {
  data: WrappedData;
  themeId: ThemeId;
  setThemeId: (theme: ThemeId) => void;
  showCost: boolean;
  setShowCost: ((show: boolean) => void) | null;
  onReplay: () => void;
}

function Finale({ data, themeId, setThemeId, showCost, setShowCost, onReplay }: FinaleProps) {
  const [format, setFormat] = useState<CardFormat>("story");
  const [status, setStatus] = useState<"idle" | "working" | "done" | "error">("idle");
  const src = useMemo(() => cardDataUrl(data, { theme: themeId, format, showCost }), [data, themeId, format, showCost]);

  const download = async () => {
    setStatus("working");
    try {
      const blob = await cardPngBlob(data, { theme: themeId, format, showCost });
      downloadBlob(blob, cardFileName(data, format));
      setStatus("done");
    } catch {
      setStatus("error");
    }
  };

  return (
    <div className="finale" data-no-nav>
      <div className={`finale__card finale__card--${format}`}>
        <img src={src} alt={`Your t3-wrapped card in the ${getTheme(themeId).name} theme`} width={CARD_SIZES[format].width} height={CARD_SIZES[format].height} />
      </div>
      <div className="finale__controls">
        <button type="button" className="btn btn--primary" onClick={download} disabled={status === "working"}>
          {status === "working" ? "Rendering…" : status === "done" ? "Downloaded ✓" : "Download PNG"}
        </button>
        <div className="segmented" role="group" aria-label="Card format">
          {CARD_FORMATS.map((f) => (
            <button key={f} type="button" aria-pressed={format === f} onClick={() => setFormat(f)} aria-label={FORMAT_NAMES[f]}>
              {FORMAT_RATIOS[f]}
            </button>
          ))}
        </div>
      </div>
      <div className="finale__controls">
        <div className="segmented segmented--themes" role="group" aria-label="Theme">
          {THEME_IDS.map((id) => (
            <button key={id} type="button" aria-pressed={themeId === id} onClick={() => setThemeId(id)}>
              <span className={`swatch swatch--${id}`} aria-hidden="true" />
              {getTheme(id).name}
            </button>
          ))}
        </div>
        {setShowCost ? (
          <button type="button" className="btn btn--ghost" aria-pressed={showCost} onClick={() => setShowCost(!showCost)}>
            {showCost ? "Hide cost" : "Show cost"}
          </button>
        ) : null}
      </div>
      {status === "error" ? <p className="small finale__error">Couldn't render the PNG in this browser. Try another browser.</p> : null}
      <div className="finale__foot">
        <button type="button" className="link-btn" onClick={onReplay}>
          ↺ Watch again
        </button>
        <a href={SITE_URL} target="_blank" rel="noreferrer">
          {SITE_URL.replace(/^https?:\/\//, "").replace(/\/$/, "")}
        </a>
      </div>
      <p className="fineprint">{DISCLAIMER}</p>
    </div>
  );
}
