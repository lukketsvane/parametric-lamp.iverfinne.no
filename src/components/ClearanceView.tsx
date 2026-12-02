import {
  FILAMENT_PRESETS,
  type AnalysisReport,
  type CadParams,
  type EngineeringSeverity,
  type FilamentId,
} from '../cad/types';

interface ClearanceViewProps {
  params: CadParams;
  analysis: AnalysisReport;
  onParamChange: <K extends keyof CadParams>(key: K, value: CadParams[K]) => void;
  onResetDefaults: () => void;
  onBackToAssembly: () => void;
}

function StatusLabel({ status }: { status: EngineeringSeverity }) {
  if (status === 'pass') {
    return (
      <span className="font-mono-tabular text-[11px] font-medium uppercase tracking-[0.08em] text-white">
        Pass
      </span>
    );
  }
  if (status === 'caution') {
    return (
      <span className="rounded-full border border-white/40 px-2 py-0.5 font-mono-tabular text-[11px] uppercase tracking-[0.08em] text-white">
        Caution
      </span>
    );
  }
  return (
    <span className="rounded-full bg-white px-2 py-0.5 font-mono-tabular text-[11px] font-semibold uppercase tracking-[0.08em] text-black">
      Fail
    </span>
  );
}

interface ParamSliderProps {
  id: string;
  label: string;
  valueLabel: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
}

function ParamSlider({
  id,
  label,
  valueLabel,
  min,
  max,
  step,
  value,
  onChange,
}: ParamSliderProps) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]">
        <label htmlFor={id} className="uppercase tracking-[0.08em] text-white/60">
          {label}
        </label>
        <span className="font-mono-tabular text-white">{valueLabel}</span>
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

/**
 * Live scaled 2D CAD cross-section diagram of a single Wood PLA half-lap mating joint (monochrome drafting).
 */
function JointCrossSectionSVG({ params, analysis }: { params: CadParams; analysis: AnalysisReport }) {
  const t = params.sliceThicknessMm;
  const c = params.slotClearanceMm;
  const r = params.rootFilletMm;
  const ch = params.leadInChamferMm;
  const slotW = t + c;

  const scale = 23;
  const cx = 230;
  const mouthY = 72;
  const slotDepthPx = 94;
  const rootY = mouthY + slotDepthPx;
  const hwSlot = slotW * 0.5 * scale;
  const hwRib = t * 0.5 * scale;
  const chPx = Math.min(ch * scale, 20);
  const rPx = Math.min(r * scale, hwSlot * 0.85);

  const wallWidthPx = params.nozzleDiameterMm * 1.05 * scale;
  const shellPairs = Math.max(1, Math.min(4, Math.floor(analysis.perimeterWallCount / 2)));

  const outerLeft = 104;
  const outerRight = 356;
  const bottomY = 224;

  const slotPath = [
    `M ${outerLeft} ${mouthY}`,
    `L ${cx - hwSlot - chPx} ${mouthY}`,
    `L ${cx - hwSlot} ${mouthY + chPx}`,
    `L ${cx - hwSlot} ${rootY - rPx}`,
    rPx > 1
      ? `A ${rPx} ${rPx} 0 0 0 ${cx - hwSlot + rPx} ${rootY}`
      : `L ${cx - hwSlot} ${rootY}`,
    `L ${cx + hwSlot - rPx} ${rootY}`,
    rPx > 1
      ? `A ${rPx} ${rPx} 0 0 0 ${cx + hwSlot} ${rootY - rPx}`
      : `L ${cx + hwSlot} ${rootY}`,
    `L ${cx + hwSlot} ${mouthY + chPx}`,
    `L ${cx + hwSlot + chPx} ${mouthY}`,
    `L ${outerRight} ${mouthY}`,
    `L ${outerRight} ${bottomY}`,
    `L ${outerLeft} ${bottomY}`,
    'Z',
  ].join(' ');

  return (
    <svg
      viewBox="0 0 460 264"
      className="w-full rounded-2xl border border-white/20 bg-black"
      role="img"
      aria-label={`Scaled CAD joint cross-section showing ${t.toFixed(1)} mm rib inside ${slotW.toFixed(2)} mm slot with R${r.toFixed(1)} mm root fillet`}
    >
      <defs>
        <pattern id="cad-grid" width="20" height="20" patternUnits="userSpaceOnUse">
          <path d="M 20 0 L 0 0 0 20" fill="none" stroke="rgba(255,255,255,0.10)" strokeWidth="1" />
        </pattern>
      </defs>
      <rect width="460" height="264" fill="url(#cad-grid)" />

      {/* Receiving panel */}
      <path d={slotPath} fill="rgba(255,255,255,0.08)" stroke="#FFFFFF" strokeWidth="1.25" />

      {/* Clearance gap indicators */}
      <rect
        x={cx - hwSlot}
        y={mouthY + chPx}
        width={Math.max(1.5, hwSlot - hwRib)}
        height={slotDepthPx - chPx - rPx * 0.4}
        fill="rgba(255,255,255,0.22)"
      />
      <rect
        x={cx + hwRib}
        y={mouthY + chPx}
        width={Math.max(1.5, hwSlot - hwRib)}
        height={slotDepthPx - chPx - rPx * 0.4}
        fill="rgba(255,255,255,0.22)"
      />

      {/* Mating rib */}
      <rect
        x={cx - hwRib}
        y={32}
        width={hwRib * 2}
        height={rootY - 34}
        rx={1.5}
        fill="#FFFFFF"
        stroke="#FFFFFF"
        strokeWidth="1.2"
      />

      {Array.from({ length: shellPairs }).map((_, i) => {
        const inset = (i + 0.5) * wallWidthPx;
        if (inset >= hwRib - 1) return null;
        return (
          <g key={i} stroke="#000000" strokeWidth="0.85" strokeDasharray="3 2" opacity="0.65">
            <line x1={cx - hwRib + inset} y1={36} x2={cx - hwRib + inset} y2={rootY - 6} />
            <line x1={cx + hwRib - inset} y1={36} x2={cx + hwRib - inset} y2={rootY - 6} />
          </g>
        );
      })}

      {/* Rib thickness */}
      <line x1={cx - hwRib} y1={22} x2={cx + hwRib} y2={22} stroke="#FFFFFF" strokeWidth="1" />
      <line x1={cx - hwRib} y1={18} x2={cx - hwRib} y2={26} stroke="#FFFFFF" strokeWidth="1" />
      <line x1={cx + hwRib} y1={18} x2={cx + hwRib} y2={26} stroke="#FFFFFF" strokeWidth="1" />
      <text
        x={cx}
        y={14}
        textAnchor="middle"
        fontFamily="JetBrains Mono, monospace"
        fontSize="10"
        fill="#FFFFFF"
      >
        t = {t.toFixed(1)} mm ({analysis.perimeterWallCount} shells)
      </text>

      {/* Slot width */}
      <line x1={cx - hwSlot} y1={240} x2={cx + hwSlot} y2={240} stroke="#FFFFFF" strokeWidth="1.1" />
      <line
        x1={cx - hwSlot}
        y1={rootY + 4}
        x2={cx - hwSlot}
        y2={244}
        stroke="rgba(255,255,255,0.65)"
        strokeWidth="0.8"
        strokeDasharray="2 2"
      />
      <line
        x1={cx + hwSlot}
        y1={rootY + 4}
        x2={cx + hwSlot}
        y2={244}
        stroke="rgba(255,255,255,0.65)"
        strokeWidth="0.8"
        strokeDasharray="2 2"
      />
      <text
        x={cx}
        y={255}
        textAnchor="middle"
        fontFamily="JetBrains Mono, monospace"
        fontSize="10"
        fill="#FFFFFF"
      >
        Slot {slotW.toFixed(2)} mm (+{(c * 0.5).toFixed(3)} mm/side)
      </text>

      {/* Root fillet */}
      <line
        x1={cx + hwSlot - rPx * 0.4}
        y1={rootY - rPx * 0.4}
        x2={364}
        y2={190}
        stroke="rgba(255,255,255,0.55)"
        strokeWidth="0.9"
      />
      <text x={368} y={188} fontFamily="JetBrains Mono, monospace" fontSize="9.5" fill="#FFFFFF">
        Fillet R{r.toFixed(1)}
      </text>
      <text
        x={368}
        y={201}
        fontFamily="JetBrains Mono, monospace"
        fontSize="9"
        fill="rgba(255,255,255,0.6)"
      >
        Kt = {analysis.stressConcentrationKt.toFixed(2)}
      </text>

      {/* Remaining ligament */}
      <line x1={92} y1={rootY} x2={92} y2={bottomY} stroke="rgba(255,255,255,0.55)" strokeWidth="1" />
      <line x1={88} y1={rootY} x2={96} y2={rootY} stroke="rgba(255,255,255,0.55)" strokeWidth="1" />
      <line x1={88} y1={bottomY} x2={96} y2={bottomY} stroke="rgba(255,255,255,0.55)" strokeWidth="1" />
      <text
        x={84}
        y={(rootY + bottomY) * 0.5 - 2}
        textAnchor="end"
        fontFamily="JetBrains Mono, monospace"
        fontSize="9.2"
        fill="rgba(255,255,255,0.6)"
      >
        Ligament
      </text>
      <text
        x={84}
        y={(rootY + bottomY) * 0.5 + 10}
        textAnchor="end"
        fontFamily="JetBrains Mono, monospace"
        fontSize="9.2"
        fill="#FFFFFF"
      >
        {analysis.minLigamentMm.toFixed(1)} mm
      </text>

      {/* Chamfer */}
      <line
        x1={cx - hwSlot - chPx * 0.5}
        y1={mouthY + chPx * 0.5}
        x2={98}
        y2={52}
        stroke="rgba(255,255,255,0.55)"
        strokeWidth="0.9"
      />
      <text
        x={94}
        y={50}
        textAnchor="end"
        fontFamily="JetBrains Mono, monospace"
        fontSize="9.2"
        fill="#FFFFFF"
      >
        Chamfer {ch.toFixed(1)}×45°
      </text>
    </svg>
  );
}

export function ClearanceView({
  params,
  analysis,
  onParamChange,
  onResetDefaults,
  onBackToAssembly,
}: ClearanceViewProps) {
  const filament = FILAMENT_PRESETS[params.filamentId];

  return (
    <main className="h-screen overflow-y-auto bg-black text-white">
      <div className="mx-auto max-w-[1200px] px-6 py-7">
        {/* Clean single-row header — strictly text-only */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/15 pb-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBackToAssembly}
              className="rounded-full border border-white/25 bg-black px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:border-white/60 whitespace-nowrap shrink-0"
            >
              3D View
            </button>
            <h1 className="font-display text-lg font-medium tracking-tight text-white">
              Tolerance & Structural Analysis
            </h1>
          </div>
          <button
            type="button"
            onClick={onResetDefaults}
            className="rounded-full border border-white/25 bg-black px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:border-white/60 whitespace-nowrap shrink-0"
          >
            Reset Defaults
          </button>
        </div>

        {/* Compact 4-Metric Strip */}
        <section
          aria-label="Structural summary metrics"
          className="mt-5 grid grid-cols-2 divide-y divide-white/15 rounded-[24px] border border-white/20 bg-black lg:grid-cols-4 lg:divide-x lg:divide-y-0"
        >
          <div className="px-5 py-4">
            <div className="text-[11px] uppercase tracking-[0.08em] text-white/55">Fit Status</div>
            <div className="mt-1.5 flex items-center gap-2.5">
              <StatusLabel status={analysis.overallStatus} />
              <span className="text-xs text-white/65">{analysis.fitClassification}</span>
            </div>
          </div>

          <div className="px-5 py-4">
            <div className="text-[11px] uppercase tracking-[0.08em] text-white/55">Safety Factor</div>
            <div className="font-mono-tabular mt-1 text-lg font-medium text-white">
              {analysis.bendingSafetyFactor.toFixed(2)}×{' '}
              <span className="text-xs font-normal text-white/55">
                (Kt {analysis.stressConcentrationKt.toFixed(2)})
              </span>
            </div>
          </div>

          <div className="px-5 py-4">
            <div className="text-[11px] uppercase tracking-[0.08em] text-white/55">
              Shells & Thermal Gap
            </div>
            <div className="font-mono-tabular mt-1 text-lg font-medium text-white">
              {analysis.perimeterWallCount} shells{' '}
              <span className="text-xs font-normal text-white/55">
                · {analysis.thermalGapMm.toFixed(1)} mm
              </span>
            </div>
          </div>

          <div className="px-5 py-4">
            <div className="text-[11px] uppercase tracking-[0.08em] text-white/55">Wood PLA Mass</div>
            <div className="font-mono-tabular mt-1 text-lg font-medium text-white">
              {analysis.estimatedMassGrams.toFixed(0)} g{' '}
              <span className="text-xs font-normal text-white/55">
                ({analysis.filamentLengthMeters.toFixed(1)} m)
              </span>
            </div>
          </div>
        </section>

        {/* Core 2-Column Workbench */}
        <section className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="rounded-[24px] border border-white/20 bg-black p-5 lg:col-span-5">
            <h2 className="text-[11px] font-medium uppercase tracking-[0.09em] text-white/55">
              Print & Form Parameters
            </h2>

            <div className="mt-4 space-y-4">
              <div>
                <label
                  htmlFor="filament-select"
                  className="block text-[11px] uppercase tracking-[0.08em] text-white/60"
                >
                  Filament ({filament.flexuralStrengthMPa} MPa · HDT {filament.hdtCelsius} °C)
                </label>
                <select
                  id="filament-select"
                  value={params.filamentId}
                  onChange={(e) => onParamChange('filamentId', e.target.value as FilamentId)}
                  className="mt-1.5 w-full rounded-full border border-white/25 bg-black px-3.5 py-2 text-xs text-white focus:border-white focus:outline-none"
                >
                  {Object.values(FILAMENT_PRESETS).map((f) => (
                    <option key={f.id} value={f.id} className="bg-black text-white">
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <span className="block text-[11px] uppercase tracking-[0.08em] text-white/60">
                    Nozzle (mm)
                  </span>
                  <div className="mt-1.5 flex gap-1.5">
                    {[0.4, 0.6, 0.8].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => onParamChange('nozzleDiameterMm', n)}
                        className={`flex-1 rounded-full py-1 font-mono-tabular text-xs transition-colors ${
                          params.nozzleDiameterMm === n
                            ? 'bg-white font-medium text-black'
                            : 'border border-white/20 bg-black text-white hover:border-white/60'
                        }`}
                      >
                        {n.toFixed(1)}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <span className="block text-[11px] uppercase tracking-[0.08em] text-white/60">
                    Layer (mm)
                  </span>
                  <div className="mt-1.5 flex gap-1.5">
                    {[0.2, 0.24, 0.28].map((lh) => (
                      <button
                        key={lh}
                        type="button"
                        onClick={() => onParamChange('layerHeightMm', lh)}
                        className={`flex-1 rounded-full py-1 font-mono-tabular text-xs transition-colors ${
                          params.layerHeightMm === lh
                            ? 'bg-white font-medium text-black'
                            : 'border border-white/20 bg-black text-white hover:border-white/60'
                        }`}
                      >
                        {lh.toFixed(2)}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
                <ParamSlider
                  id="param-thickness"
                  label="Thickness"
                  valueLabel={`${params.sliceThicknessMm.toFixed(1)} mm`}
                  min={2.2}
                  max={6.0}
                  step={0.1}
                  value={params.sliceThicknessMm}
                  onChange={(v) => onParamChange('sliceThicknessMm', v)}
                />
                <ParamSlider
                  id="param-clearance"
                  label="Clearance"
                  valueLabel={`+${params.slotClearanceMm.toFixed(2)} mm`}
                  min={0.05}
                  max={0.45}
                  step={0.01}
                  value={params.slotClearanceMm}
                  onChange={(v) => onParamChange('slotClearanceMm', v)}
                />
                <ParamSlider
                  id="param-fillet"
                  label="Root Fillet"
                  valueLabel={`R${params.rootFilletMm.toFixed(1)} mm`}
                  min={0.0}
                  max={2.0}
                  step={0.1}
                  value={params.rootFilletMm}
                  onChange={(v) => onParamChange('rootFilletMm', v)}
                />
                <ParamSlider
                  id="param-chamfer"
                  label="Chamfer"
                  valueLabel={`${params.leadInChamferMm.toFixed(1)} mm`}
                  min={0.0}
                  max={1.2}
                  step={0.1}
                  value={params.leadInChamferMm}
                  onChange={(v) => onParamChange('leadInChamferMm', v)}
                />
              </div>

              <div className="border-t border-white/15 pt-4">
                <div className="mb-3 text-[11px] uppercase tracking-[0.09em] text-white/55">
                  Sculptural Hood Form
                </div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
                  <ParamSlider
                    id="param-height"
                    label="Height"
                    valueLabel={`${params.overallHeightMm} mm`}
                    min={195}
                    max={275}
                    step={5}
                    value={params.overallHeightMm}
                    onChange={(v) => onParamChange('overallHeightMm', v)}
                  />
                  <ParamSlider
                    id="param-rib-bend"
                    label="Rib Bend"
                    valueLabel={`${params.ribBendMm.toFixed(0)} mm`}
                    min={0}
                    max={24}
                    step={1}
                    value={params.ribBendMm}
                    onChange={(v) => onParamChange('ribBendMm', v)}
                  />
                  <ParamSlider
                    id="param-hood-flare"
                    label="Cheek Flare"
                    valueLabel={`${params.hoodOverhangMm.toFixed(0)} mm`}
                    min={8}
                    max={34}
                    step={1}
                    value={params.hoodOverhangMm}
                    onChange={(v) => onParamChange('hoodOverhangMm', v)}
                  />
                  <ParamSlider
                    id="param-dome-lean"
                    label="Lean"
                    valueLabel={`${params.domeLeanDeg.toFixed(0)}°`}
                    min={-8}
                    max={16}
                    step={1}
                    value={params.domeLeanDeg}
                    onChange={(v) => onParamChange('domeLeanDeg', v)}
                  />
                  <ParamSlider
                    id="param-cowl-asym"
                    label="Asymmetry"
                    valueLabel={`${params.cowlAsymmetryMm.toFixed(0)} mm`}
                    min={0}
                    max={22}
                    step={1}
                    value={params.cowlAsymmetryMm}
                    onChange={(v) => onParamChange('cowlAsymmetryMm', v)}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Right: Joint Cross-Section + Integrity Checks */}
          <div className="flex flex-col gap-5 lg:col-span-7">
            <div className="rounded-[24px] border border-white/20 bg-black p-5">
              <div className="mb-3 flex items-baseline justify-between gap-2">
                <h2 className="text-[11px] font-medium uppercase tracking-[0.09em] text-white/55">
                  Half-Lap Slot Cross-Section
                </h2>
                <span className="font-mono-tabular text-[11px] uppercase tracking-[0.08em] text-white/55">
                  XY Print Grain
                </span>
              </div>
              <JointCrossSectionSVG params={params} analysis={analysis} />
            </div>

            <div className="rounded-[24px] border border-white/20 bg-black p-5">
              <h2 className="mb-3 text-[11px] font-medium uppercase tracking-[0.09em] text-white/55">
                Integrity Checks
              </h2>
              <div className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
                {analysis.checks.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-3 border-b border-white/10 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="text-white">{item.label}</div>
                      <div className="font-mono-tabular text-[11px] text-white/55">
                        {item.measured}
                      </div>
                    </div>
                    <StatusLabel status={item.status} />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Mating Constraints Table */}
        <section className="mt-6 overflow-hidden rounded-[24px] border border-white/20 bg-black">
          <div className="flex items-baseline justify-between border-b border-white/15 px-5 py-3.5">
            <h2 className="text-[11px] font-medium uppercase tracking-[0.09em] text-white/55">
              Mating Constraints
            </h2>
            <span className="font-mono-tabular text-xs text-white/55">
              {analysis.totalInterlockingJoints} interlocking joints
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-white/15 text-[11px] uppercase tracking-[0.08em] text-white/55">
                  <th className="px-5 py-3 font-medium">Constraint</th>
                  <th className="px-4 py-3 font-medium">Mating Parts</th>
                  <th className="px-4 py-3 font-medium">Joints</th>
                  <th className="px-4 py-3 font-medium">Slot / Clearance</th>
                  <th className="px-4 py-3 font-medium">Ligament</th>
                  <th className="px-5 py-3 text-right font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {analysis.constraints.map((mc) => (
                  <tr key={mc.code} className="hover:bg-white/5">
                    <td className="px-5 py-3">
                      <span className="font-mono-tabular font-semibold text-white">{mc.code}</span>
                      <span className="ml-2 text-white/60">{mc.title}</span>
                    </td>
                    <td className="px-4 py-3 text-white/80">
                      {mc.partGroupA} ↔ {mc.partGroupB}
                    </td>
                    <td className="font-mono-tabular px-4 py-3 text-white">{mc.jointCount}</td>
                    <td className="font-mono-tabular px-4 py-3 text-white">
                      {mc.slotWidthMm.toFixed(2)} mm (+{mc.totalClearanceMm.toFixed(2)})
                    </td>
                    <td className="font-mono-tabular px-4 py-3 text-white">
                      {mc.minLigamentMm.toFixed(1)} mm
                    </td>
                    <td className="px-5 py-3 text-right">
                      <StatusLabel status={mc.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </main>
  );
}
