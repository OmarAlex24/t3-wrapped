import type { WrappedPower } from "../contract";

export interface PowerInput {
  runs: number;
  activeDays: number;
  longestStreakDays: number;
  subagents: number;
  /** Total input + output tokens, or null when the install has no token source. */
  tokens: number | null;
  /** Unique local Git commits. Used in place of runs only when there are no agent runs. */
  commits?: number;
}

interface Component {
  key: "runs" | "commits" | "activeDays" | "streak" | "subagents" | "tokens";
  value: number;
  /** Values at or below this score nothing. */
  floor: number;
  /** The value that maxes the component out: an extreme year, not a typical one. */
  target: number;
  weight: number;
}

const COMPONENTS = (input: PowerInput): Component[] => [
  input.runs === 0 && (input.commits ?? 0) > 0
    ? { key: "commits", value: input.commits ?? 0, floor: 0, target: 5_000, weight: 0.3 }
    : { key: "runs", value: input.runs, floor: 0, target: 25_000, weight: 0.3 },
  { key: "activeDays", value: input.activeDays, floor: 0, target: 330, weight: 0.2 },
  { key: "streak", value: input.longestStreakDays, floor: 0, target: 90, weight: 0.15 },
  { key: "subagents", value: input.subagents, floor: 0, target: 10_000, weight: 0.15 },
  ...(input.tokens === null
    ? []
    : [{ key: "tokens" as const, value: input.tokens, floor: 1_000_000, target: 10_000_000_000, weight: 0.2 }]),
];

// Log scale so the first hundred runs matter more than the last hundred; the exponent keeps a
// handful of runs from already reading as a third of the way to the top.
function strength(component: Component): number {
  if (component.value <= component.floor) return 0;
  const floor = Math.log1p(component.floor);
  const position = (Math.log1p(component.value) - floor) / (Math.log1p(component.target) - floor);
  return Math.min(1, position) ** 1.5;
}

export function powerTier(score: number): string {
  if (score >= 90) return "God Mode";
  if (score >= 75) return "Swarm Commander";
  if (score >= 55) return "Hyperdrive";
  if (score >= 30) return "Flow State";
  if (score >= 10) return "Builder";
  return "First Spark";
}

const TAGLINES: Record<string, string> = {
  "First Spark": "Every engineering org starts with a single prompt.",
  Builder: "You turned small experiments into shipped work.",
  "Flow State": "You found a rhythm and kept the agents moving.",
  Hyperdrive: "You orchestrated serious momentum this year.",
  "Swarm Commander": "You coordinated agents like a seasoned engineering lead.",
  "God Mode": "You ran agents like a one-person engineering org.",
};

const BADGES: Record<Component["key"], string> = {
  runs: "10x Orchestrator",
  commits: "Commit Machine",
  activeDays: "Daily Driver",
  streak: "Consistency Engine",
  subagents: "Swarm Master",
  tokens: "Token Titan",
};

/** Pure power-level calculation. Missing token data redistributes the token weight instead of capping the score. */
export function computePower(input: PowerInput): WrappedPower {
  const components = COMPONENTS(input);
  const totalWeight = components.reduce((sum, component) => sum + component.weight, 0);
  const weighted = components.reduce((sum, component) => sum + strength(component) * component.weight, 0);
  const score = Math.max(0, Math.min(100, Math.round((weighted / totalWeight) * 100)));
  let strongest = components[0]!;
  for (const component of components.slice(1)) {
    if (strength(component) > strength(strongest)) strongest = component;
  }
  const tier = powerTier(score);
  return {
    tier,
    badge: score >= 99 ? "Top 1%" : BADGES[strongest.key],
    score,
    tagline: TAGLINES[tier] ?? TAGLINES["First Spark"]!,
  };
}
