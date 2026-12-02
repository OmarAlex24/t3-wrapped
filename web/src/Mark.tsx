import { MARK_RIBBON, MARK_W } from "../../src/render/svg";

/** The t3-wrapped mark: a W with a ribbon wrapped over one corner, drawn from the renderer's own paths. */
export function Mark({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <rect width="48" height="48" rx="13" fill="#FFFFFF" />
      <path d={MARK_W + MARK_RIBBON} fill="#09090B" />
    </svg>
  );
}
