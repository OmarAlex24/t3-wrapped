import { useId } from "react";
import { markBody } from "../../src/render/mark";

/** The t3-wrapped chrome mark, drawn from the renderer's own markup with ids unique to this instance. */
export function Mark({ size = 28, className }: { size?: number; className?: string }) {
  const prefix = `twm${useId().replace(/[^\w-]/g, "")}`;
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 128 128"
      aria-hidden="true"
      focusable="false"
      dangerouslySetInnerHTML={{ __html: markBody(prefix) }}
    />
  );
}
