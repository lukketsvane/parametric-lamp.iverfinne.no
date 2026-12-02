import { useCallback, useEffect, useMemo, useState } from 'react';
import { analyzeAssembly } from '../cad/analysis';
import {
  buildAssembledOrSingleSTL,
  buildEngineeringSpecJSON,
  buildNestedPlateSTL,
  buildNestingSVG,
  triggerBrowserDownload,
} from '../cad/exporters';
import { generateLampParts, mapLocalPointToWorldMm } from '../cad/lampGeometry';
import { nestPartsOnPlates } from '../cad/nesting';
import {
  DEFAULT_CAD_PARAMS,
  type BuildPlateId,
  type CadParams,
  type CameraPresetId,
  type MaterialFinishId,
  type PartOverride,
  type WorkspaceTab,
} from '../cad/types';
import { BottomDock } from '../components/BottomDock';
import { ClearanceView } from '../components/ClearanceView';
import { NestingView } from '../components/NestingView';
import { StudioTitleOverlay } from '../components/StudioTitleOverlay';
import { LampViewport } from '../scene/LampViewport';
import type { LampId } from './types';

interface CowlLampStudioProps {
  activeLampId: LampId;
  onSelectLamp: (id: LampId) => void;
}

export function CowlLampStudio({ activeLampId, onSelectLamp }: CowlLampStudioProps) {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('assembly');
  const [params, setParams] = useState<CadParams>(DEFAULT_CAD_PARAMS);
  const [explodeFactor, setExplodeFactor] = useState(0);
  const [materialFinish, setMaterialFinish] = useState<MaterialFinishId>('birch-wood-pla');
  const [cameraPreset, setCameraPreset] = useState<CameraPresetId>('hero');
  const [cameraPresetSeq, setCameraPresetSeq] = useState(0);
  const [ledOn, setLedOn] = useState(true);
  const [dockCollapsed, setDockCollapsed] = useState(true);
  const [selectedPartId, setSelectedPartId] = useState<string | null>(null);

  const handleSelectPart = useCallback((partId: string | null) => {
    setSelectedPartId(partId);
    if (partId) {
      setDockCollapsed(false);
    }
  }, []);

  const parts = useMemo(() => generateLampParts(params), [params]);
  const analysis = useMemo(() => analyzeAssembly(params, parts), [params, parts]);
  const plates = useMemo(() => nestPartsOnPlates(parts, params), [parts, params]);

  const assemblyBounds = useMemo(() => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const part of parts) {
      const halfT = part.thicknessMm * 0.5;
      for (const pt of part.contour) {
        for (const w of [-halfT, halfT]) {
          const [wx, wy, wz] = mapLocalPointToWorldMm(pt.x, pt.y, w, part);
          if (wx < minX) minX = wx;
          if (wx > maxX) maxX = wx;
          if (wy < minY) minY = wy;
          if (wy > maxY) maxY = wy;
          if (wz < minZ) minZ = wz;
          if (wz > maxZ) maxZ = wz;
        }
      }
    }
    return {
      widthMm: Number.isFinite(maxX - minX) ? maxX - minX : params.baseRadiusMm * 2,
      depthMm: Number.isFinite(maxZ - minZ) ? maxZ - minZ : params.baseRadiusMm * 2,
      heightMm: Number.isFinite(maxY - minY) ? maxY - minY : params.overallHeightMm,
    };
  }, [parts, params.baseRadiusMm, params.overallHeightMm]);

  const selectedPart = useMemo(
    () => (selectedPartId ? parts.find((p) => p.id === selectedPartId) ?? null : null),
    [parts, selectedPartId],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (activeTab !== 'assembly') return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.key === 'h' || e.key === 'H') {
        setDockCollapsed((prev) => !prev);
      } else if (e.key === 'Escape') {
        setSelectedPartId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab]);

  const handleParamChange = useCallback(
    <K extends keyof CadParams>(key: K, value: CadParams[K]) => {
      setParams((prev) => ({ ...prev, [key]: value }));
    },
    [],
  );

  const handlePartOverrideChange = useCallback(
    <K extends keyof PartOverride>(partId: string, key: K, value: PartOverride[K]) => {
      setParams((prev) => {
        const current = { ...(prev.partOverrides[partId] ?? {}) };
        if (value === undefined || (key !== 'thicknessOverrideMm' && value === 0)) {
          delete current[key];
        } else {
          current[key] = value;
        }
        const nextOverrides = { ...prev.partOverrides };
        if (Object.keys(current).length === 0) {
          delete nextOverrides[partId];
        } else {
          nextOverrides[partId] = current;
        }
        return { ...prev, partOverrides: nextOverrides };
      });
    },
    [],
  );

  const handleResetPartOverride = useCallback((partId: string) => {
    setParams((prev) => {
      if (!prev.partOverrides[partId]) return prev;
      const nextOverrides = { ...prev.partOverrides };
      delete nextOverrides[partId];
      return { ...prev, partOverrides: nextOverrides };
    });
  }, []);

  const handleResetAllPartOverrides = useCallback(() => {
    setParams((prev) =>
      Object.keys(prev.partOverrides).length === 0 ? prev : { ...prev, partOverrides: {} },
    );
  }, []);

  const handleCameraPreset = useCallback((preset: CameraPresetId) => {
    setCameraPreset(preset);
    setCameraPresetSeq((n) => n + 1);
  }, []);

  const handleResetView = useCallback(() => {
    setExplodeFactor(0);
    setSelectedPartId(null);
    setCameraPreset('hero');
    setCameraPresetSeq((n) => n + 1);
  }, []);

  const handleDownloadAssembledSTL = useCallback(() => {
    const { buffer } = buildAssembledOrSingleSTL(parts, false);
    triggerBrowserDownload(buffer, 'cowl-waffle-lamp-assembled.stl', 'application/octet-stream');
  }, [parts]);

  const handleDownloadPlateSTL = useCallback(
    (plateIndex: number) => {
      const plate = plates[plateIndex];
      if (!plate) return;
      const { buffer } = buildNestedPlateSTL(plate, parts);
      triggerBrowserDownload(
        buffer,
        `cowl-waffle-lamp-plate-${plateIndex + 1}.stl`,
        'application/octet-stream',
      );
    },
    [plates, parts],
  );

  const handleDownloadPlateSVG = useCallback(
    (plateIndex: number) => {
      const plate = plates[plateIndex];
      if (!plate) return;
      const svg = buildNestingSVG(plate, parts, params);
      triggerBrowserDownload(svg, `cowl-waffle-lamp-plate-${plateIndex + 1}.svg`, 'image/svg+xml');
    },
    [plates, parts, params],
  );

  const handleDownloadPartSTL = useCallback(
    (partId: string) => {
      const part = parts.find((p) => p.id === partId);
      if (!part) return;
      const { buffer } = buildAssembledOrSingleSTL([part], true);
      triggerBrowserDownload(
        buffer,
        `cowl-waffle-lamp-${part.id.toLowerCase()}.stl`,
        'application/octet-stream',
      );
    },
    [parts],
  );

  const handleDownloadSpecJSON = useCallback(() => {
    const json = buildEngineeringSpecJSON(params, parts, analysis, plates);
    triggerBrowserDownload(json, 'cowl-waffle-lamp-engineering-spec.json', 'application/json');
  }, [params, parts, analysis, plates]);

  return (
    <div
      className="flex h-screen w-screen flex-col overflow-hidden bg-black text-white"
      data-active-tab={activeTab}
      data-engineering-status={analysis.overallStatus}
    >
      {activeTab === 'assembly' && (
        <main className="relative flex-1 overflow-hidden bg-black">
          <StudioTitleOverlay
            title="Cowl 01"
            widthMm={assemblyBounds.widthMm}
            depthMm={assemblyBounds.depthMm}
            heightMm={assemblyBounds.heightMm}
            partCount={parts.length}
          />

          <LampViewport
            params={params}
            parts={parts}
            analysis={analysis}
            explodeFactor={explodeFactor}
            materialFinish={materialFinish}
            cameraPreset={cameraPreset}
            cameraPresetSeq={cameraPresetSeq}
            ledOn={ledOn}
            selectedPartId={selectedPartId}
            onSelectPart={handleSelectPart}
          />

          <BottomDock
            activeLampId={activeLampId}
            onSelectLamp={onSelectLamp}
            params={params}
            parts={parts}
            analysis={analysis}
            explodeFactor={explodeFactor}
            materialFinish={materialFinish}
            cameraPreset={cameraPreset}
            ledOn={ledOn}
            collapsed={dockCollapsed}
            selectedPart={selectedPart}
            onExplodeChange={setExplodeFactor}
            onParamChange={handleParamChange}
            onPartOverrideChange={handlePartOverrideChange}
            onResetPartOverride={handleResetPartOverride}
            onResetAllPartOverrides={handleResetAllPartOverrides}
            onSelectPart={handleSelectPart}
            onFinishChange={setMaterialFinish}
            onCameraPreset={handleCameraPreset}
            onToggleLed={() => setLedOn((prev) => !prev)}
            onToggleCollapsed={() => setDockCollapsed((prev) => !prev)}
            onClearSelection={() => setSelectedPartId(null)}
            onResetView={handleResetView}
            onOpenPlates={() => setActiveTab('print')}
            onOpenClearance={() => setActiveTab('clearance')}
            onExportSTL={handleDownloadAssembledSTL}
          />
        </main>
      )}

      {activeTab === 'clearance' && (
        <ClearanceView
          params={params}
          analysis={analysis}
          onParamChange={handleParamChange}
          onResetDefaults={() => setParams(DEFAULT_CAD_PARAMS)}
          onBackToAssembly={() => setActiveTab('assembly')}
        />
      )}

      {activeTab === 'print' && (
        <NestingView
          params={params}
          parts={parts}
          analysis={analysis}
          plates={plates}
          onPlatePresetChange={(id: BuildPlateId) => handleParamChange('buildPlateId', id)}
          onDownloadPlateSTL={handleDownloadPlateSTL}
          onDownloadPlateSVG={handleDownloadPlateSVG}
          onDownloadPartSTL={handleDownloadPartSTL}
          onDownloadSpecJSON={handleDownloadSpecJSON}
          onBackToAssembly={() => setActiveTab('assembly')}
        />
      )}
    </div>
  );
}
