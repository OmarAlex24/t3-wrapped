import { DEFAULT_CARD_OPTIONS, THEME_IDS, type ThemeId } from "../../../src/contract";
import { buildCardModel, getTheme, type Theme } from "../../../src/render/index";
import { cardDataUrl } from "../card-image";
import { buildSlides } from "../story/slides";
import { DEMO, type PreviewMode } from "./content";
import { ArrowRight } from "./icons";

export interface Preview {
  theme: ThemeId;
  mode: PreviewMode;
  hideCost: boolean;
}

export const DEFAULT_PREVIEW: Preview = { theme: DEFAULT_CARD_OPTIONS.theme, mode: "hybrid", hideCost: false };

const MODES: { id: PreviewMode; label: string; note: string }[] = [
  { id: "hybrid", label: "T3 + Git", note: "Agent runs and commits" },
  { id: "git", label: "Git only", note: "After a wiped database" },
];

const ON_CARD = [
  { name: "Runs, threads and commits", what: "With the year charted month by month" },
  { name: "Agent hours and shell commands", what: "How long and how hard your agents worked" },
  { name: "Autonomy and worktrees", what: "How much ran without waiting for approval" },
];

const FILES = [
  { name: "t3-wrapped-2026.png", what: "The card, 9:16 or 1:1" },
  { name: "t3-wrapped-2026.html", what: "The story, works offline" },
  { name: "t3-wrapped-2026.json", what: "The summary behind both" },
];

/** Whether this preview shows dollar figures: Git-only reports carry no cost at all. */
export function previewShowsCost(preview: Preview): boolean {
  return !preview.hideCost && DEMO[preview.mode].cost !== null;
}

// Each variant embeds its fonts, so a rendered card is ~200 KB of URL. There are at most sixteen.
const rendered = new Map<string, string>();
function cardUrl(preview: Preview): string {
  const showCost = previewShowsCost(preview);
  const key = `${preview.mode}:${preview.theme}:${showCost}`;
  let url = rendered.get(key);
  if (url === undefined) {
    url = cardDataUrl(DEMO[preview.mode], { theme: preview.theme, format: "story", showCost });
    rendered.set(key, url);
  }
  return url;
}

function cardAlt(preview: Preview): string {
  const data = DEMO[preview.mode];
  const model = buildCardModel(data, { showCost: previewShowsCost(preview) });
  const figures = [model.runs, ...model.specs.slice(0, 4)].map((cell) => `${cell.value}${"unit" in cell && cell.unit ? cell.unit : ""} ${cell.label.toLowerCase()}`);
  return `Sample t3-wrapped card for @${model.handle} in the ${getTheme(preview.theme).name} theme: ${figures.join(", ")}, best month ${model.bestMonth.value}, ${model.tier}.`;
}

/** Three chips that tell the themes apart on a black page. Signature's ink would vanish there. */
function swatch(theme: Theme): string[] {
  return theme.id === "signature" ? [theme.bg, theme.powerAccent, theme.muted] : theme.series.slice(0, 3);
}

export function storyLength(mode: PreviewMode): number {
  return buildSlides(DEMO[mode]).length + 1;
}

interface ShowcaseProps {
  preview: Preview;
  onChange: (preview: Preview) => void;
  onPlay: () => void;
}

/** The hero stage: the real card renderer on sample data, with the choices the CLI offers. */
export function Showcase({ preview, onChange, onPlay }: ShowcaseProps) {
  const costAvailable = DEMO[preview.mode].cost !== null;
  const theme = getTheme(preview.theme);
  return (
    <div className="lp-stage">
      <div className="lp-stage-head">
        <span className="lp-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span className="lp-stage-title">Sample data · @{DEMO[preview.mode].profile.handle}</span>
        <span className="lp-stage-meta">Rendered in your browser</span>
      </div>

      <div className="lp-stage-body">
        <div className="lp-rail">
          <fieldset className="lp-choice">
            <legend className="lp-eyebrow">Theme</legend>
            {THEME_IDS.map((id) => {
              const option = getTheme(id);
              return (
                <label key={id} className={`lp-option${preview.theme === id ? " is-checked" : ""}`}>
                  <input type="radio" name="lp-theme" checked={preview.theme === id} onChange={() => onChange({ ...preview, theme: id })} />
                  <span className="lp-swatch" aria-hidden="true">
                    {swatch(option).map((color) => (
                      <i key={color} style={{ background: color }} />
                    ))}
                  </span>
                  <span className="lp-option-label">{option.name}</span>
                </label>
              );
            })}
          </fieldset>

          <fieldset className="lp-choice">
            <legend className="lp-eyebrow">Data found</legend>
            {MODES.map((mode) => (
              <label key={mode.id} className={`lp-option${preview.mode === mode.id ? " is-checked" : ""}`}>
                <input type="radio" name="lp-mode" checked={preview.mode === mode.id} onChange={() => onChange({ ...preview, mode: mode.id })} />
                <span className="lp-option-label">
                  {mode.label}
                  <small>{mode.note}</small>
                </span>
              </label>
            ))}
          </fieldset>

          <div className="lp-choice">
            <p className="lp-eyebrow">Privacy</p>
            <button
              type="button"
              role="switch"
              className="lp-switch"
              aria-checked={costAvailable && preview.hideCost}
              disabled={!costAvailable}
              onClick={() => onChange({ ...preview, hideCost: !preview.hideCost })}
            >
              <span className="lp-switch-track" aria-hidden="true" />
              <span className="lp-switch-label">
                Hide $ cost
                <small>{costAvailable ? "Same as --no-cost" : "Git history has no cost data"}</small>
              </span>
            </button>
          </div>
        </div>

        <figure className={`lp-card lp-card--${preview.theme}`}>
          <img src={cardUrl(preview)} alt={cardAlt(preview)} width={1080} height={1920} decoding="sync" />
        </figure>

        <div className="lp-rail lp-rail-end">
          <div className="lp-choice">
            <p className="lp-eyebrow">On the card</p>
            <ul className="lp-files lp-files--plain">
              {ON_CARD.map((item) => (
                <li key={item.name}>
                  <strong>{item.name}</strong>
                  <span>{item.what}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="lp-choice">
            <p className="lp-eyebrow">One run writes</p>
            <ul className="lp-files">
              {FILES.map((file) => (
                <li key={file.name}>
                  <code>{file.name}</code>
                  <span>{file.what}</span>
                </li>
              ))}
            </ul>
          </div>

          <button type="button" className="lp-btn lp-btn-ghost lp-stage-play" onClick={onPlay}>
            Play the {storyLength(preview.mode)}-slide story
            <ArrowRight />
          </button>
        </div>
      </div>
      <p className="sr-only" role="status">
        Preview: {theme.name} theme, {preview.mode === "git" ? "Git only" : "T3 Code and Git"}
        {previewShowsCost(preview) ? "" : ", no dollar figures"}.
      </p>
    </div>
  );
}
