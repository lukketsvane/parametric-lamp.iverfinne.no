interface StudioTitleOverlayProps {
  title: string;
  widthMm: number;
  depthMm: number;
  heightMm: number;
  partCount: number;
}

export function StudioTitleOverlay({
  title,
  widthMm,
  depthMm,
  heightMm,
  partCount,
}: StudioTitleOverlayProps) {
  return (
    <header
      className="pointer-events-none fixed top-5 left-6 z-30 select-none"
      data-testid="studio-title-overlay"
    >
      <h1 className="text-[19px] leading-tight font-medium tracking-[-0.02em] text-white">
        {title}
      </h1>
      <p className="mt-1 font-mono-tabular text-[11px] leading-none tracking-[0.02em] text-white/55">
        {Math.round(widthMm)} × {Math.round(depthMm)} × {Math.round(heightMm)} mm · {partCount}{' '}
        {partCount === 1 ? 'part' : 'parts'}
      </p>
    </header>
  );
}
