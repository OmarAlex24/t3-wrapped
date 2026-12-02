/** The t3-wrapped mark: a wrapped parcel on a white rounded square. Mirrors `markSvg` in the renderer. */
export function Mark({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <rect width="48" height="48" rx="13" fill="#FFFFFF" />
      <path d="M12 20h24v16a3 3 0 0 1-3 3H15a3 3 0 0 1-3-3z" fill="#09090B" />
      <path d="M10 15.5a2.5 2.5 0 0 1 2.5-2.5h23a2.5 2.5 0 0 1 2.5 2.5V18H10z" fill="#09090B" />
      <path d="M21.5 20h5v19h-5zM21.5 13h5v5h-5z" fill="#FFFFFF" />
      <path
        d="M24 12.5c-2-4-7.5-5-8.5-2.5S19 13 24 12.5zM24 12.5c2-4 7.5-5 8.5-2.5S29 13 24 12.5z"
        fill="none"
        stroke="#09090B"
        strokeWidth="2.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}
