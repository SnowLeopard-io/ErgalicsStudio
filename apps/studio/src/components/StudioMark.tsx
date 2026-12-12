/** A stack of three survey planes, shared by the launch screen and workbench. */
export function StudioMark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 26 26" fill="var(--color-accent)" aria-hidden="true">
      <path d="M13 0 26 6 13 12 0 6Z" />
      <path opacity=".72" d="M0 13 5.4 10.5 13 14l7.6-3.5L26 13l-13 6Z" />
      <path opacity=".46" d="m0 20 5.4-2.5L13 21l7.6-3.5L26 20l-13 6Z" />
    </svg>
  );
}
