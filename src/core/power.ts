import type { WrappedPower } from "../contract";

export interface PowerInput {
  runs: number;
  activeDays: number;
  longestStreakDays: number;
  subagents: number;
  /** Total input + output tokens, or null when the install has no token source. */
  tokens: number | null;
}

interface Component {
  key: "runs" | "activeDays" | "streak" | "subagents" | "tokens";
  value: number;
  target: number;
  weight: number;
}

const COMPONENTS = (input: PowerInput): Component[] => [
  { key: "runs", value: input.runs, target: 10_000, weight: 0.3 },
  { key: "activeDays", value: input.activeDays, target: 250, weight: 0.2 },
  { key: "streak", value: input.longestStreakDays, target: 30, weight: 0.15 },
  { key: "subagents", value: input.subagents, target: 2_500, weight: 0.15 },
  ...(input.tokens === null
    ? []
    : [{ key: "tokens" as const, value: input.tokens, target: 1_000_000_000, weight: 0.2 }]),
];

function strength(component: Component): number {
  if (component.value <= 0) return 0;
  return Math.min(1, Math.log1p(component.value) / Math.log1p(component.target));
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
