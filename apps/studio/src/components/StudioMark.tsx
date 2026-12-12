export function StudioMark({ size = 24 }: { size?: number }) {
  return (
    <img
      src="./ico.ico"
      alt=""
      width={size}
      height={size}
      style={{ objectFit: 'contain' }}
      aria-hidden="true"
    />
  );
}
