import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  AnalysisReport,
  CadParams,
  CadPartSpec,
  CameraPresetId,
  MaterialFinishId,
  PartOverride,
} from '../cad/types';

interface BottomDockProps {
  params: CadParams;
  parts: CadPartSpec[];
  analysis: AnalysisReport;
  explodeFactor: number;
  materialFinish: MaterialFinishId;
  cameraPreset: CameraPresetId;
  ledOn: boolean;
  collapsed: boolean;
  selectedPart: CadPartSpec | null;
  onExplodeChange: (v: number) => void;
  onParamChange: <K extends keyof CadParams>(key: K, value: CadParams[K]) => void;
  onPartOverrideChange: <K extends keyof PartOverride>(
    partId: string,
    key: K,
    value: PartOverride[K],
  ) => void;
  onResetPartOverride: (partId: string) => void;
  onResetAllPartOverrides: () => void;
  onSelectPart: (partId: string | null) => void;
  onFinishChange: (finish: MaterialFinishId) => void;
  onCameraPreset: (preset: CameraPresetId) => void;
  onToggleLed: () => void;
  onToggleCollapsed: () => void;
  onClearSelection: () => void;
  onResetView: () => void;
  onOpenPlates: () => void;
  onOpenClearance: () => void;
  onExportSTL: () => void;
}

const FINISH_OPTIONS: { id: MaterialFinishId; label: string }[] = [
  { id: 'birch-wood-pla', label: 'Birch' },
  { id: 'natural-wood-pla', label: 'Wood' },
  { id: 'clay', label: 'Clay' },
  { id: 'normal', label: 'Normal' },
  { id: 'clearance-map', label: 'Fit' },
];

const CAMERA_OPTIONS: { id: CameraPresetId; label: string }[] = [
  { id: 'hero', label: '3/4' },
  { id: 'crown', label: 'Top' },
  { id: 'slot', label: 'Slot' },
];

interface DockSliderProps {
  id: string;
  label: string;
  displayValue: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
}

function DockSlider({
  id,
  label,
  displayValue,
  min,
  max,
  step,
  value,
  onChange,
}: DockSliderProps) {
  return (
    <div className="min-w-0">
      <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] whitespace-nowrap">
        <label htmlFor={id} className="uppercase tracking-[0.08em] text-white/60">
          {label}
        </label>
        <span className="font-mono-tabular text-white">{displayValue}</span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="cad-slider w-full"
      />
    </div>
  );
}

function fmtSigned(v: number, unit = 'mm', decimals = 0): string {
  const rounded = Number(v.toFixed(decimals));
  const prefix = rounded > 0 ? '+' : '';
  return `${prefix}${rounded.toFixed(decimals)}${unit}`;
}

export function BottomDock({
  params,
  parts,
  analysis,
  explodeFactor,
  materialFinish,
  cameraPreset,
  ledOn,
  collapsed,
  selectedPart,
  onExplodeChange,
  onParamChange,
  onPartOverrideChange,
  onResetPartOverride,
  onResetAllPartOverrides,
  onSelectPart,
  onFinishChange,
  onCameraPreset,
  onToggleLed,
  onToggleCollapsed,
  onClearSelection,
  onResetView,
  onOpenPlates,
  onOpenClearance,
  onExportSTL,
}: BottomDockProps) {
  const verdictLabel =
    analysis.overallStatus === 'pass'
      ? 'PASS'
      : analysis.overallStatus === 'caution'
        ? 'CAUTION'
        : 'FAIL';

  const overrideCount = Object.keys(params.partOverrides ?? {}).length;
  const currentOverride: PartOverride = selectedPart
    ? (params.partOverrides?.[selectedPart.id] ?? {})
    : {};
  const isPartModified = Boolean(selectedPart && Object.keys(currentOverride).length > 0);

  const selectedIndex = selectedPart ? parts.findIndex((p) => p.id === selectedPart.id) : -1;
  const stepSelectedPart = (dir: -1 | 1) => {
    if (parts.length === 0) return;
    if (selectedIndex < 0) {
      onSelectPart(parts[0].id);
      return;
    }
    const nextIdx = (selectedIndex + dir + parts.length) % parts.length;
    onSelectPart(parts[nextIdx].id);
  };

  const pillClass = (active: boolean) =>
    `rounded-full px-3 py-1 text-xs transition-colors whitespace-nowrap shrink-0 ${
      active
        ? 'bg-white text-black font-medium'
        : 'border border-white/20 bg-black text-white hover:border-white/60'
    }`;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-5 z-20 flex justify-center px-4">
      <section
        aria-label="3D assembly controls"
        className={`pointer-events-auto w-full max-w-[490px] border border-white/20 bg-black transition-all ${
          collapsed ? 'rounded-full px-3.5 py-2.5' : 'rounded-[26px] px-5 py-4'
        }`}
      >
        {/* Minimal Capsule Header (matches parametric.iverfinne.no structure in pure black & white) */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={onToggleCollapsed}
              className="rounded-full border border-white/25 bg-black px-3.5 py-1.5 text-[11px] font-medium uppercase tracking-[0.1em] text-white transition-colors hover:border-white/60 whitespace-nowrap shrink-0"
            >
              {selectedPart ? selectedPart.id : 'COWL LAMP'}
            </button>

            <span className="truncate font-mono-tabular text-[11px] uppercase tracking-[0.08em] text-white/55">
              {selectedPart
                ? `${selectedPart.bounds2D.widthMm.toFixed(0)}×${selectedPart.bounds2D.heightMm.toFixed(0)} MM`
                : `${analysis.totalParts} PARTS · ${verdictLabel}`}
            </span>
          </div>

          {/* Strictly icon-only circular actions */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onExportSTL}
              aria-label="Download assembled STL"
              title="Download STL"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white text-black transition-opacity hover:opacity-85"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={onToggleCollapsed}
              aria-expanded={!collapsed}
              aria-label={collapsed ? 'Open controls' : 'Close controls'}
              title={collapsed ? 'Open Controls (H)' : 'Close Controls (H)'}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/25 bg-black text-white transition-colors hover:border-white/60"
            >
              {collapsed ? (
                <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* Expanded Parametric Controls Drawer */}
        {!collapsed && (
          <div className="mt-4 max-h-[68vh] space-y-3.5 overflow-y-auto border-t border-white/15 pt-4">
            {/* Scope Row: Global vs Per-Panel */}
            <div className="flex items-center gap-3">
              <span className="w-16 shrink-0 text-[11px] uppercase tracking-[0.09em] text-white/55">
                Scope
              </span>
              <div role="group" aria-label="Adjustment scope" className="flex flex-wrap items-center gap-1.5">
                <button type="button" onClick={onClearSelection} className={pillClass(!selectedPart)}>
                  Global
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!selectedPart) onSelectPart('HA-08');
                  }}
                  className={pillClass(Boolean(selectedPart))}
                >
                  Panel{overrideCount > 0 ? ` (${overrideCount})` : ''}
                </button>
                {overrideCount > 0 && !selectedPart && (
                  <button
                    type="button"
                    onClick={onResetAllPartOverrides}
                    className="rounded-full border border-white/20 px-3 py-1 text-xs text-white/75 transition-colors hover:border-white/60 hover:text-white"
                  >
                    Reset Custom
                  </button>
                )}
              </div>
            </div>

            {/* Active Panel Selector Row */}
            {selectedPart && (
              <div className="flex items-center gap-3">
                <span className="w-16 shrink-0 text-[11px] uppercase tracking-[0.09em] text-white/55">
                  Panel
                </span>
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => stepSelectedPart(-1)}
                    aria-label="Previous panel"
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/25 bg-black text-white transition-colors hover:border-white/60"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>

                  <select
                    aria-label="Select CAD panel to adjust"
                    value={selectedPart.id}
                    onChange={(e) => onSelectPart(e.target.value)}
                    className="min-w-0 flex-1 rounded-full border border-white/25 bg-black px-3 py-1 font-mono-tabular text-xs text-white focus:border-white focus:outline-none"
                  >
                    {parts.map((p) => {
                      const mod = Boolean(params.partOverrides?.[p.id]);
                      return (
                        <option key={p.id} value={p.id} className="bg-black text-white">
                          {p.id} · {p.name}
                          {mod ? ' *' : ''}
                        </option>
                      );
                    })}
                  </select>

                  <button
                    type="button"
                    onClick={() => stepSelectedPart(1)}
                    aria-label="Next panel"
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/25 bg-black text-white transition-colors hover:border-white/60"
                  >
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>

                  {isPartModified && (
                    <button
                      type="button"
                      onClick={() => onResetPartOverride(selectedPart.id)}
                      className="rounded-full border border-white/25 px-2.5 py-1 text-xs text-white transition-colors hover:border-white/60 whitespace-nowrap shrink-0"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Finish Row */}
            <div className="flex items-center gap-3">
              <span className="w-16 shrink-0 text-[11px] uppercase tracking-[0.09em] text-white/55">
                Finish
              </span>
              <div role="group" aria-label="Material finish" className="flex flex-wrap items-center gap-1.5">
                {FINISH_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onFinishChange(opt.id)}
                    className={pillClass(materialFinish === opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* View & Workspace Row */}
            <div className="flex items-center gap-3">
              <span className="w-16 shrink-0 text-[11px] uppercase tracking-[0.09em] text-white/55">
                View
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {CAMERA_OPTIONS.map((cam) => (
                  <button
                    key={cam.id}
                    type="button"
                    onClick={() => onCameraPreset(cam.id)}
                    className={pillClass(cameraPreset === cam.id)}
                  >
                    {cam.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={onResetView}
                  className="rounded-full border border-white/20 bg-black px-3 py-1 text-xs text-white/75 transition-colors hover:border-white/60 hover:text-white whitespace-nowrap shrink-0"
                >
                  Reset
                </button>
                <button
                  type="button"
                  onClick={onOpenPlates}
                  className="rounded-full border border-white/20 bg-black px-3 py-1 text-xs text-white transition-colors hover:border-white/60 whitespace-nowrap shrink-0"
                >
                  Plates
                </button>
                <button
                  type="button"
                  onClick={onOpenClearance}
                  className="rounded-full border border-white/20 bg-black px-3 py-1 text-xs text-white transition-colors hover:border-white/60 whitespace-nowrap shrink-0"
                >
                  Tolerance
                </button>
              </div>
            </div>

            {/* LED Bulb Switch Bar (modeled after MAX DETAIL bar in parametric.iverfinne.no) */}
            <button
              type="button"
              role="switch"
              aria-checked={ledOn}
              onClick={onToggleLed}
              className="flex w-full items-center justify-between rounded-full border border-white/20 bg-black px-4 py-2 transition-colors hover:border-white/50"
            >
              <span className="text-[11px] uppercase tracking-[0.09em] text-white">LED Bulb</span>
              <span
                className={`relative inline-flex h-5 w-9 items-center rounded-full border transition-colors ${
                  ledOn ? 'border-white bg-white' : 'border-white/30 bg-black'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
                    ledOn ? 'translate-x-4 bg-black' : 'translate-x-0.5 bg-white'
                  }`}
                />
              </span>
            </button>

            {/* Parametric Sliders Grid (Global or Selected Panel) */}
            <div className="border-t border-white/15 pt-3.5">
              {selectedPart ? (
                <>
                  {selectedPart.category === 'hood-arch' && (
                    <div className="grid grid-cols-2 gap-x-5 gap-y-3">
                      <DockSlider
                        id="panel-bend-slider"
                        label="Bend"
                        displayValue={`${(selectedPart.bendSpec?.bendMm ?? params.ribBendMm).toFixed(0)}mm`}
                        min={-14}
                        max={18}
                        step={1}
                        value={currentOverride.bendDeltaMm ?? 0}
                        onChange={(v) => onPartOverrideChange(selectedPart.id, 'bendDeltaMm', v)}
                      />
                      <DockSlider
                        id="panel-left-flare"
                        label="L Flare"
                        displayValue={fmtSigned(currentOverride.leftFlareDeltaMm ?? 0)}
                        min={-16}
                        max={24}
                        step={1}
                        value={currentOverride.leftFlareDeltaMm ?? 0}
                        onChange={(v) => onPartOverrideChange(selectedPart.id, 'leftFlareDeltaMm', v)}
                      />
                      <DockSlider
                        id="panel-right-flare"
                        label="R Flare"
                        displayValue={fmtSigned(currentOverride.rightFlareDeltaMm ?? 0)}
                        min={-16}
                        max={24}
                        step={1}
                        value={currentOverride.rightFlareDeltaMm ?? 0}
                        onChange={(v) => onPartOverrideChange(selectedPart.id, 'rightFlareDeltaMm', v)}
                      />
                      <DockSlider
                        id="panel-height"
                        label="Height"
                        displayValue={fmtSigned(currentOverride.heightDeltaMm ?? 0)}
                        min={-16}
                        max={18}
                        step={1}
                        value={currentOverride.heightDeltaMm ?? 0}
                        onChange={(v) => onPartOverrideChange(selectedPart.id, 'heightDeltaMm', v)}
                      />
                      <DockSlider
                        id="panel-sweep"
                        label="Sweep"
                        displayValue={fmtSigned(currentOverride.tipSweepDeltaMm ?? 0)}
                        min={-14}
                        max={18}
                        step={1}
                        value={currentOverride.tipSweepDeltaMm ?? 0}
                        onChange={(v) => onPartOverrideChange(selectedPart.id, 'tipSweepDeltaMm', v)}
                      />
                      <DockSlider
                        id="panel-zshift"
                        label="Z Shift"
                        displayValue={fmtSigned(currentOverride.zShiftDeltaMm ?? 0, 'mm', 1)}
                        min={-6}
                        max={6}
                        step={0.5}
                        value={currentOverride.zShiftDeltaMm ?? 0}
                        onChange={(v) => onPartOverrideChange(selectedPart.id, 'zShiftDeltaMm', v)}
                      />
                    </div>
                  )}

                  {selectedPart.category === 'radial-fin' && (
                    <div className="grid grid-cols-2 gap-x-5 gap-y-3">
                      <DockSlider
                        id="panel-fin-height"
                        label="Tip Height"
                        displayValue={fmtSigned(currentOverride.heightDeltaMm ?? 0)}
                        min={-30}
                        max={40}
                        step={1}
                        value={currentOverride.heightDeltaMm ?? 0}
                        onChange={(v) => onPartOverrideChange(selectedPart.id, 'heightDeltaMm', v)}
                      />
                      <DockSlider
                        id="panel-fin-radial"
                        label="Radius"
                        displayValue={fmtSigned(currentOverride.radialDeltaMm ?? 0)}
                        min={-5}
                        max={14}
                        step={1}
                        value={currentOverride.radialDeltaMm ?? 0}
                        onChange={(v) => onPartOverrideChange(selectedPart.id, 'radialDeltaMm', v)}
                      />
                      <DockSlider
                        id="panel-fin-width"
                        label="Blade Depth"
                        displayValue={fmtSigned(currentOverride.innerWidthDeltaMm ?? 0)}
                        min={-5}
                        max={8}
                        step={1}
                        value={currentOverride.innerWidthDeltaMm ?? 0}
                        onChange={(v) => onPartOverrideChange(selectedPart.id, 'innerWidthDeltaMm', v)}
                      />
                      <DockSlider
                        id="panel-fin-angle"
                        label="Angle"
                        displayValue={fmtSigned(currentOverride.angleDeltaDeg ?? 0, '°', 1)}
                        min={-6}
                        max={6}
                        step={0.5}
                        value={currentOverride.angleDeltaDeg ?? 0}
                        onChange={(v) => onPartOverrideChange(selectedPart.id, 'angleDeltaDeg', v)}
                      />
                      <DockSlider
                        id="panel-thickness"
                        label="Thickness"
                        displayValue={`${selectedPart.thicknessMm.toFixed(1)}mm`}
                        min={2.4}
                        max={6.0}
                        step={0.1}
                        value={selectedPart.thicknessMm}
                        onChange={(v) => onPartOverrideChange(selectedPart.id, 'thicknessOverrideMm', v)}
                      />
                    </div>
                  )}

                  {selectedPart.category === 'spine-arch' && (
                    <div className="grid grid-cols-2 gap-x-5 gap-y-3">
                      <DockSlider
                        id="panel-spine-height"
                        label="Crown Height"
                        displayValue={fmtSigned(currentOverride.heightDeltaMm ?? 0)}
                        min={-14}
                        max={18}
                        step={1}
                        value={currentOverride.heightDeltaMm ?? 0}
                        onChange={(v) => onPartOverrideChange(selectedPart.id, 'heightDeltaMm', v)}
                      />
                      <DockSlider
                        id="panel-spine-radial"
                        label="Outer Radius"
                        displayValue={fmtSigned(currentOverride.radialDeltaMm ?? 0)}
                        min={-5}
                        max={12}
                        step={1}
                        value={currentOverride.radialDeltaMm ?? 0}
                        onChange={(v) => onPartOverrideChange(selectedPart.id, 'radialDeltaMm', v)}
                      />
                      <DockSlider
                        id="panel-thickness"
                        label="Thickness"
                        displayValue={`${selectedPart.thicknessMm.toFixed(1)}mm`}
                        min={2.4}
                        max={6.0}
                        step={0.1}
                        value={selectedPart.thicknessMm}
                        onChange={(v) => onPartOverrideChange(selectedPart.id, 'thicknessOverrideMm', v)}
                      />
                    </div>
                  )}

                  {(selectedPart.category === 'upper-ring' ||
                    selectedPart.category === 'lower-ring') && (
                    <div className="grid grid-cols-2 gap-x-5 gap-y-3">
                      <DockSlider
                        id="panel-ring-elev"
                        label="Elevation"
                        displayValue={fmtSigned(currentOverride.heightDeltaMm ?? 0)}
                        min={-16}
                        max={16}
                        step={1}
                        value={currentOverride.heightDeltaMm ?? 0}
                        onChange={(v) => onPartOverrideChange(selectedPart.id, 'heightDeltaMm', v)}
                      />
                      <DockSlider
                        id="panel-ring-rim"
                        label="Outer Rim"
                        displayValue={fmtSigned(currentOverride.radialDeltaMm ?? 0)}
                        min={-4}
                        max={10}
                        step={1}
                        value={currentOverride.radialDeltaMm ?? 0}
                        onChange={(v) => onPartOverrideChange(selectedPart.id, 'radialDeltaMm', v)}
                      />
                      <DockSlider
                        id="panel-thickness"
                        label="Thickness"
                        displayValue={`${selectedPart.thicknessMm.toFixed(1)}mm`}
                        min={2.4}
                        max={6.0}
                        step={0.1}
                        value={selectedPart.thicknessMm}
                        onChange={(v) => onPartOverrideChange(selectedPart.id, 'thicknessOverrideMm', v)}
                      />
                    </div>
                  )}
                </>
              ) : (
                <div className="grid grid-cols-2 gap-x-5 gap-y-3">
                  <DockSlider
                    id="dock-explode-slider"
                    label="Explode"
                    displayValue={`${Math.round(explodeFactor * 100)}%`}
                    min={0}
                    max={100}
                    step={1}
                    value={Math.round(explodeFactor * 100)}
                    onChange={(v) => onExplodeChange(v / 100)}
                  />
                  <DockSlider
                    id="dock-bend-slider"
                    label="Bend"
                    displayValue={`${params.ribBendMm.toFixed(0)}mm`}
                    min={0}
                    max={24}
                    step={1}
                    value={params.ribBendMm}
                    onChange={(v) => onParamChange('ribBendMm', v)}
                  />
                  <DockSlider
                    id="dock-flare-slider"
                    label="Flare"
                    displayValue={`${params.hoodOverhangMm.toFixed(0)}mm`}
                    min={8}
                    max={34}
                    step={1}
                    value={params.hoodOverhangMm}
                    onChange={(v) => onParamChange('hoodOverhangMm', v)}
                  />
                  <DockSlider
                    id="dock-thickness-slider"
                    label="Thickness"
                    displayValue={`${params.sliceThicknessMm.toFixed(1)}mm`}
                    min={2.2}
                    max={6.0}
                    step={0.1}
                    value={params.sliceThicknessMm}
                    onChange={(v) => onParamChange('sliceThicknessMm', v)}
                  />
                  <DockSlider
                    id="dock-clearance-slider"
                    label="Clearance"
                    displayValue={`+${params.slotClearanceMm.toFixed(2)}`}
                    min={0.05}
                    max={0.45}
                    step={0.01}
                    value={params.slotClearanceMm}
                    onChange={(v) => onParamChange('slotClearanceMm', v)}
                  />
                </div>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
