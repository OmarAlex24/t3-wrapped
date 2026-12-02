import { markBody } from "../../src/render/mark";

const BODY = { __html: markBody() };

/** The t3-wrapped mark in full colour, drawn from the renderer's own markup. */
export function Mark({ size = 28, className }: { size?: number; className?: string }) {
  return <svg className={className} width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" focusable="false" dangerouslySetInnerHTML={BODY} />;
}
