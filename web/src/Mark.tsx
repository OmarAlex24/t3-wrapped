/** The t3-wrapped mark: a parcel seen from above, tied off-centre. Mirrors `markSvg` in the renderer. */
export function Mark({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <rect width="48" height="48" rx="13" fill="#FFFFFF" />
      <path d="M11 15a4 4 0 0 1 4-4h3v7h-7zM22 11h11a4 4 0 0 1 4 4v3H22zM11 22h7v15h-3a4 4 0 0 1-4-4zM22 22h15v11a4 4 0 0 1-4 4H22z" fill="#09090B" />
    </svg>
  );
}
