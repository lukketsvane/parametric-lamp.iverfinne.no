import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { formatMinutes } from '../cad/nesting';
import {
  BUILD_PLATE_PRESETS,
  FILAMENT_PRESETS,
  type AnalysisReport,
  type BuildPlateId,
  type CadParams,
  type CadPartSpec,
  type NestedPartPlacement,
  type NestedPlate,
  type Point2D,
} from '../cad/types';

interface NestingViewProps {
  params: CadParams;
  parts: CadPartSpec[];
  analysis: AnalysisReport;
  plates: NestedPlate[];
  onPlatePresetChange: (id: BuildPlateId) => void;
  onDownloadPlateSTL: (plateIndex: number) => void;
  onDownloadPlateSVG: (plateIndex: number) => void;
  onDownloadPartSTL: (partId: string) => void;
  onDownloadSpecJSON: () => void;
  onBackToAssembly: () => void;
}

function mapLoopToPlatePath(
  pts: Point2D[],
  part: CadPartSpec,
  pl: NestedPartPlacement,
  plateDepthMm: number,
): string {
  if (pts.length === 0) return '';
  return (
    pts
      .map((p, idx) => {
        const relU = p.x - part.bounds2D.minX;
        const relV = p.y - part.bounds2D.minY;
        const x = pl.rotated90 ? pl.xMm + relV : pl.xMm + relU;
        const y = pl.rotated90 ? pl.yMm + (part.bounds2D.widthMm - relU) : pl.yMm + relV;
        const svgY = plateDepthMm - y;
        return `${idx === 0 ? 'M' : 'L'}${x.toFixed(2)},${svgY.toFixed(2)}`;
      })
      .join(' ') + ' Z'
  );
}

export function NestingView({
  params,
  parts,
  analysis,
  plates,
  onPlatePresetChange,
  onDownloadPlateSTL,
  onDownloadPlateSVG,
  onDownloadPartSTL,
  onDownloadSpecJSON,
  onBackToAssembly,
}: NestingViewProps) {
  const [activePlateIdx, setActivePlateIdx] = useState(0);
  const [selectedPartId, setSelectedPartId] = useState<string | null>(
    plates[0]?.placements[0]?.partId ?? null,
  );

  const safeIdx = Math.min(activePlateIdx, Math.max(0, plates.length - 1));
  const activePlate = plates[safeIdx];

  const partMap = useMemo(() => new Map(parts.map((p) => [p.id, p])), [parts]);
  const selectedPart =
    (selectedPartId && partMap.get(selectedPartId)) ||
    (activePlate?.placements[0] ? partMap.get(activePlate.placements[0].partId) : undefined) ||
    null;

  const totalMinutes = plates.reduce((acc, pl) => acc + pl.estimatedPrintMinutes, 0);
  const totalMassG = plates.reduce((acc, pl) => acc + pl.massGrams, 0);
  const filament = FILAMENT_PRESETS[params.filamentId];

  return (
    <main className="h-screen overflow-y-auto bg-black text-white">
      <div className="mx-auto max-w-[1200px] px-6 py-7">
        {/* Minimal Pure Black & White Header — strictly text-only controls */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/15 pb-4">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onBackToAssembly}
              className="rounded-full border border-white/25 bg-black px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:border-white/60 whitespace-nowrap shrink-0"
            >
              3D View
            </button>
            <h1 className="font-display text-lg font-medium tracking-tight text-white">
              Print Plates
            </h1>
            <span className="font-mono-tabular text-xs text-white/55">
              {plates.length} plates · {parts.length} parts · {totalMassG.toFixed(0)} g ·{' '}
              {formatMinutes(totalMinutes)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label="Printer build plate preset"
              value={params.buildPlateId}
              onChange={(e) => {
                onPlatePresetChange(e.target.value as BuildPlateId);
                setActivePlateIdx(0);
              }}
              className="rounded-full border border-white/25 bg-black px-3.5 py-1.5 text-xs text-white focus:border-white focus:outline-none"
            >
              {Object.values(BUILD_PLATE_PRESETS).map((preset) => (
                <option key={preset.id} value={preset.id} className="bg-black text-white">
                  {preset.name}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={onDownloadSpecJSON}
              className="rounded-full border border-white/25 bg-black px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:border-white/60 whitespace-nowrap shrink-0"
            >
              Spec JSON
            </button>
          </div>
        </div>

        {/* Plate Switcher & Direct Plate Export Bar */}
        {activePlate && (
          <>
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
              <div
                role="tablist"
                aria-label="Build plates"
                className="flex flex-wrap items-center gap-1.5"
              >
                {plates.map((pl) => {
                  const isSelected = pl.plateIndex === safeIdx;
                  return (
                    <button
                      key={pl.plateIndex}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      onClick={() => {
                        setActivePlateIdx(pl.plateIndex);
                        setSelectedPartId(pl.placements[0]?.partId ?? null);
                      }}
                      className={`rounded-full px-3 py-1 font-mono-tabular text-xs transition-colors whitespace-nowrap shrink-0 ${
                        isSelected
                          ? 'bg-white font-medium text-black'
                          : 'border border-white/20 bg-black text-white hover:border-white/60'
                      }`}
                    >
                      Plate {pl.plateIndex + 1} ({pl.placements.length})
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onDownloadPlateSVG(activePlate.plateIndex)}
                  className="rounded-full border border-white/25 bg-black px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:border-white/60 whitespace-nowrap shrink-0"
                >
                  SVG
                </button>
                <button
                  type="button"
                  onClick={() => onDownloadPlateSTL(activePlate.plateIndex)}
                  className="rounded-full bg-white px-4 py-1.5 text-xs font-medium text-black transition-opacity hover:opacity-85 whitespace-nowrap shrink-0"
                >
                  Plate {activePlate.plateIndex + 1} STL
                </button>
              </div>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* Left: Interactive 1:1 Build Plate SVG */}
              <div className="rounded-[24px] border border-white/20 bg-black p-5 lg:col-span-7">
                <div className="mx-auto max-w-[470px]">
                  <svg
                    viewBox={`0 0 ${activePlate.plateWidthMm} ${activePlate.plateDepthMm}`}
                    className="w-full rounded-2xl border border-white/20 bg-black"
                    role="img"
                    aria-label={`Build plate ${activePlate.plateIndex + 1} nesting layout containing ${activePlate.placements.length} parts`}
                  >
                    <defs>
                      <pattern id="bed-grid-20" width="20" height="20" patternUnits="userSpaceOnUse">
                        <path
                          d="M 20 0 L 0 0 0 20"
                          fill="none"
                          stroke="rgba(255,255,255,0.10)"
                          strokeWidth="0.6"
                        />
                      </pattern>
                    </defs>
                    <rect
                      width={activePlate.plateWidthMm}
                      height={activePlate.plateDepthMm}
                      fill="url(#bed-grid-20)"
                    />
                    <rect
                      x={BUILD_PLATE_PRESETS[params.buildPlateId].marginMm}
                      y={BUILD_PLATE_PRESETS[params.buildPlateId].marginMm}
                      width={
                        activePlate.plateWidthMm -
                        2 * BUILD_PLATE_PRESETS[params.buildPlateId].marginMm
                      }
                      height={
                        activePlate.plateDepthMm -
                        2 * BUILD_PLATE_PRESETS[params.buildPlateId].marginMm
                      }
                      fill="none"
                      stroke="rgba(255,255,255,0.28)"
                      strokeWidth="0.6"
                      strokeDasharray="3 2"
                    />

                    {activePlate.placements.map((pl) => {
                      const part = partMap.get(pl.partId);
                      if (!part) return null;
                      const isSelected = selectedPart?.id === part.id;
                      const dOuter = mapLoopToPlatePath(
                        part.contour,
                        part,
                        pl,
                        activePlate.plateDepthMm,
                      );
                      const dHoles = part.holes
                        .map((h) => mapLoopToPlatePath(h, part, pl, activePlate.plateDepthMm))
                        .join(' ');
                      let labelLocalU = (part.bounds2D.minX + part.bounds2D.maxX) * 0.5;
                      let labelLocalV = (part.bounds2D.minY + part.bounds2D.maxY) * 0.5;
                      if (part.category === 'spine-arch') {
                        labelLocalV = part.bounds2D.maxY - 14;
                      } else if (part.category === 'hood-arch') {
                        labelLocalV = part.bounds2D.maxY - 11;
                      } else if (part.category === 'lower-ring') {
                        labelLocalU = 0;
                        labelLocalV = part.bounds2D.maxY > 10 ? 50 : -50;
                      }
                      const relU = labelLocalU - part.bounds2D.minX;
                      const relV = labelLocalV - part.bounds2D.minY;
                      const cx = pl.rotated90 ? pl.xMm + relV : pl.xMm + relU;
                      const py = pl.rotated90
                        ? pl.yMm + (part.bounds2D.widthMm - relU)
                        : pl.yMm + relV;
                      const cy = activePlate.plateDepthMm - py;

                      return (
                        <g
                          key={pl.partId}
                          onClick={() => setSelectedPartId(part.id)}
                          className="cursor-pointer"
                        >
                          <path
                            d={`${dOuter} ${dHoles}`}
                            fill={isSelected ? '#FFFFFF' : 'rgba(255,255,255,0.08)'}
                            fillRule="evenodd"
                            stroke="#FFFFFF"
                            strokeOpacity={isSelected ? 1 : 0.65}
                            strokeWidth={isSelected ? 0.95 : 0.65}
                          />
                          <text
                            x={cx}
                            y={cy}
                            textAnchor="middle"
                            dominantBaseline="middle"
                            fontFamily="JetBrains Mono, monospace"
                            fontSize="5.4"
                            fontWeight={600}
                            fill={isSelected ? '#000000' : '#FFFFFF'}
                            style={{ pointerEvents: 'none' }}
                          >
                            {part.id}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                </div>

                <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 font-mono-tabular text-xs text-white/55">
                  <span>
                    {activePlate.plateWidthMm} × {activePlate.plateDepthMm} mm ·{' '}
                    {activePlate.utilizationPct.toFixed(1)}% packed
                  </span>
                  <span>
                    {activePlate.massGrams.toFixed(0)} g ·{' '}
                    {formatMinutes(activePlate.estimatedPrintMinutes)}
                  </span>
                </div>
              </div>

              {/* Right: Selected Part + Parts on Plate with Direct Single-Part STL Downloads */}
              <div className="flex flex-col gap-5 lg:col-span-5">
                {selectedPart && (
                  <div className="rounded-[24px] border border-white/20 bg-black p-5">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <h2 className="font-display text-sm font-medium text-white">
                          {selectedPart.id} — {selectedPart.name}
                        </h2>
                        <div className="font-mono-tabular mt-1 text-xs text-white/55">
                          {selectedPart.bounds2D.widthMm.toFixed(1)} ×{' '}
                          {selectedPart.bounds2D.heightMm.toFixed(1)} ×{' '}
                          {selectedPart.thicknessMm.toFixed(1)} mm · {selectedPart.slots.length} slots
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onDownloadPartSTL(selectedPart.id)}
                        className="rounded-full bg-white px-3.5 py-1.5 text-xs font-medium text-black transition-opacity hover:opacity-85 whitespace-nowrap shrink-0"
                      >
                        {selectedPart.id} STL
                      </button>
                    </div>
                  </div>
                )}

                <div className="overflow-hidden rounded-[24px] border border-white/20 bg-black">
                  <div className="border-b border-white/15 px-5 py-3">
                    <h3 className="text-[11px] font-medium uppercase tracking-[0.09em] text-white/55">
                      Plate {activePlate.plateIndex + 1} Parts
                    </h3>
                  </div>
                  <div className="divide-y divide-white/10">
                    {activePlate.placements.map((pl) => {
                      const isSelected = selectedPart?.id === pl.partId;
                      return (
                        <div
                          key={pl.partId}
                          className={`flex items-center justify-between gap-2 px-5 py-2.5 text-xs transition-colors ${
                            isSelected ? 'bg-white text-black' : 'bg-black text-white hover:bg-white/5'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedPartId(pl.partId)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <span className="font-mono-tabular font-semibold">{pl.partId}</span>
                            <span className={`ml-2 ${isSelected ? 'text-black/80' : 'text-white/75'}`}>
                              {pl.partName}
                            </span>
                          </button>
                          <span
                            className={`font-mono-tabular whitespace-nowrap ${
                              isSelected ? 'text-black/70' : 'text-white/55'
                            }`}
                          >
                            {pl.widthMm.toFixed(0)}×{pl.heightMm.toFixed(0)} · {pl.massGrams.toFixed(1)} g
                          </span>
                          {/* Strictly icon-only circular download trigger */}
                          <button
                            type="button"
                            onClick={() => onDownloadPartSTL(pl.partId)}
                            aria-label={`Download ${pl.partId} STL`}
                            title={`Download ${pl.partId} STL`}
                            className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border transition-colors ${
                              isSelected
                                ? 'border-black/30 bg-black text-white hover:opacity-85'
                                : 'border-white/25 bg-black text-white hover:border-white/60'
                            }`}
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </>
        )}

        {/* Compact Wood PLA Slicer Strip */}
        <section
          aria-label="Recommended Wood PLA slicer settings"
          className="mt-6 grid grid-cols-2 divide-y divide-white/15 rounded-[24px] border border-white/20 bg-black text-xs lg:grid-cols-4 lg:divide-x lg:divide-y-0"
        >
          <div className="px-5 py-4">
            <div className="text-[11px] uppercase tracking-[0.08em] text-white/55">Nozzle & Layer</div>
            <div className="font-mono-tabular mt-1 text-white">
              {params.nozzleDiameterMm.toFixed(1)} mm Hardened · {params.layerHeightMm.toFixed(2)} mm
            </div>
          </div>
          <div className="px-5 py-4">
            <div className="text-[11px] uppercase tracking-[0.08em] text-white/55">Walls & Infill</div>
            <div className="font-mono-tabular mt-1 text-white">
              {Math.min(4, Math.max(3, Math.floor(analysis.perimeterWallCount / 2)))} Perimeters · 25% Gyroid
            </div>
          </div>
          <div className="px-5 py-4">
            <div className="text-[11px] uppercase tracking-[0.08em] text-white/55">
              Temp ({filament.shortName})
            </div>
            <div className="font-mono-tabular mt-1 text-white">
              {filament.printTempC} °C Nozzle · {filament.bedTempC} °C Bed
            </div>
          </div>
          <div className="px-5 py-4">
            <div className="text-[11px] uppercase tracking-[0.08em] text-white/55">First Layer</div>
            <div className="font-mono-tabular mt-1 text-white">
              -0.15 mm Elephant Foot Comp.
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
