/** Normalization for model and provider identifiers. Pure and shared by scanning, metrics and tests. */

const EFFORT_SUFFIX = /-(?:low|medium|high|xhigh|max)$/i;
const BUILD_SUFFIX = /-(?:19\d{6}|20\d{6}|\d{4})$/;

/** Canonical id used for grouping: lowercase, provider prefix, effort/build suffixes and `[1m]` removed. */
export function normalizeModelId(raw: string): string {
  let id = raw.trim().toLowerCase();
  if (id.length === 0) return "unknown";
  const slash = id.lastIndexOf("/");
  if (slash !== -1) id = id.slice(slash + 1);
  id = id.replace(/\[[^\]]*\]/g, "");
  id = id.replace(/[_.\s]+/g, "-");
  let previous = "";
  while (previous !== id) {
    previous = id;
    id = id.replace(EFFORT_SUFFIX, "");
    id = id.replace(BUILD_SUFFIX, "");
  }
  id = id.replace(/-+/g, "-").replace(/^-|-$/g, "");
  return id.length === 0 ? "unknown" : id;
}

const MODEL_WORDS: Record<string, string> = {
  ai: "AI",
  api: "API",
  claude: "Claude",
  codex: "Codex",
  deepseek: "DeepSeek",
  devin: "Devin",
  fable: "Fable",
  flash: "Flash",
  gemini: "Gemini",
  gpt: "GPT",
  grok: "Grok",
  haiku: "Haiku",
  k2: "K2",
  kimi: "Kimi",
  llama: "Llama",
  mistral: "Mistral",
  neon: "Neon",
  opus: "Opus",
  pro: "Pro",
  qwen: "Qwen",
  sonnet: "Sonnet",
  swe: "SWE",
  ultra: "Ultra",
};

function joinNumericRuns(id: string): string {
  let output = id;
  let previous = "";
  while (previous !== output) {
    previous = output;
    output = output.replace(/(\d)-(\d)/g, "$1.$2");
  }
  return output;
}

function displayToken(token: string): string {
  const lower = token.toLowerCase();
  const known = MODEL_WORDS[lower];
  if (known !== undefined) return known;
  if (/^v\d/.test(lower)) return `V${lower.slice(1)}`;
  if (/^[a-z]\d/.test(lower)) return lower.toUpperCase();
  if (/^\d/.test(lower)) return lower;
  return lower
    .split(/(?=[A-Z])/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join("");
}

/** Readable model label. Unknown ids still become title-cased, hyphen-separated words. */
export function displayModelName(raw: string): string {
  const id = normalizeModelId(raw);
  if (id === "unknown") return "Unknown model";
  const compact = joinNumericRuns(id);
  const tokens = compact.split("-").filter(Boolean);
  if (tokens[0] === "claude" || tokens[0] === "anthropic") tokens.shift();
  if (tokens.length === 0) return "Unknown model";

  const words = tokens.map(displayToken);
  const first = tokens[0]?.toLowerCase();
  if ((first === "gpt" || first === "swe") && tokens.length > 1 && /^\d/.test(tokens[1] ?? "")) {
    const head = `${words[0]}-${words[1]}`;
    return [head, ...words.slice(2)].join(" ");
  }
  return words.join(" ");
}

export interface ProviderName {
  id: string;
  name: string;
}

const PROVIDER_NAMES: Record<string, string> = {
  claude: "Claude",
  codex: "Codex",
  cursor: "Cursor",
  opencode: "OpenCode",
  antigravity: "Antigravity",
  devin: "Devin",
  grok: "Grok",
  pi: "Pi",
  muse: "Muse Code",
  kiro: "Kiro",
  fx: "fx",
};

function compactProviderId(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function readableProviderFallback(value: string): string {
  const spaced = value
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[-_]+/g, " ")
    .trim();
  if (spaced.length === 0) return "Unknown";
  return spaced
    .split(/\s+/)
    .map((word) => (word.toLowerCase() === "fx" ? "fx" : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()))
    .join(" ");
}

/** Maps provider ids and provider instance ids (`claudeAgent`, `acpRegistry_devin`) to stable display names. */
export function normalizeProvider(raw: string): ProviderName {
  let value = raw.trim();
  if (value.length === 0) return { id: "unknown", name: "Unknown" };
  value = value.split(":", 1)[0] ?? value;
  if (value.startsWith("acpRegistry_")) value = value.slice("acpRegistry_".length);
  if (compactProviderId(value) === "claudeagent") value = "claude";
  if (compactProviderId(value) === "musecode") value = "muse";

  const compact = compactProviderId(value);
  const mapped = PROVIDER_NAMES[compact];
  if (mapped !== undefined) return { id: compact, name: mapped };
  return { id: compact.length === 0 ? "unknown" : compact, name: readableProviderFallback(value) };
}
