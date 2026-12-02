import { useCallback, useEffect, useState } from 'react';
import { CowlLampStudio } from './lamps/CowlLampStudio';
import { ElytraLampStudio } from './lamps/ElytraLampStudio';
import { HelioLampStudio } from './lamps/HelioLampStudio';
import { KantLampStudio } from './lamps/KantLampStudio';
import { LatticeLampStudio } from './lamps/LatticeLampStudio';
import { LouverLampStudio } from './lamps/LouverLampStudio';
import { SluseLampStudio } from './lamps/SluseLampStudio';
import {
  LAMP_CATALOG,
  getLampCatalogEntry,
  parseLampId,
  stepLampId,
  type LampId,
} from './lamps/types';
import { resetStudioDirectionalLight } from './scene/studioLighting';

function resolveInitialLampId(): LampId {
  if (typeof window === 'undefined') return 'cowl-01';
  const params = new URLSearchParams(window.location.search);
  return parseLampId(params.get('lamp')) ?? parseLampId(window.location.hash) ?? 'cowl-01';
}

export default function App() {
  const [activeLampId, setActiveLampId] = useState<LampId>(resolveInitialLampId);

  const handleSelectLamp = useCallback((id: LampId) => {
    setActiveLampId(id);
    if (typeof window !== 'undefined') {
      const nextHash = `#${id}`;
      if (window.location.hash !== nextHash) {
        window.history.replaceState(null, '', nextHash);
      }
    }
  }, []);

  useEffect(() => {
    const entry = getLampCatalogEntry(activeLampId);
    document.title = `${entry.title} — Parametric Lamp Studio`;
  }, [activeLampId]);

  useEffect(() => {
    const onHashChange = () => {
      const parsed = parseLampId(window.location.hash);
      if (parsed) setActiveLampId(parsed);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === '[') {
        handleSelectLamp(stepLampId(activeLampId, -1));
      } else if (e.key === ']') {
        handleSelectLamp(stepLampId(activeLampId, 1));
      } else if (e.key === '0') {
        resetStudioDirectionalLight();
      } else if (e.key >= '1' && e.key <= String(LAMP_CATALOG.length)) {
        const entry = LAMP_CATALOG[Number(e.key) - 1];
        if (entry) handleSelectLamp(entry.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeLampId, handleSelectLamp]);

  return (
    <div
      className="relative h-screen w-screen overflow-hidden bg-black text-white"
      data-active-lamp={activeLampId}
    >
      <a
        href="https://iverfinne.no"
        target="_blank"
        rel="noopener noreferrer"
        className="fixed top-5 right-6 z-30 text-xs font-normal tracking-[0.02em] text-white/70 transition-colors hover:text-white"
      >
        iverfinne.no
      </a>

      {activeLampId === 'cowl-01' && (
        <CowlLampStudio activeLampId={activeLampId} onSelectLamp={handleSelectLamp} />
      )}

      {activeLampId === 'kant-l01' && (
        <KantLampStudio activeLampId={activeLampId} onSelectLamp={handleSelectLamp} />
      )}

      {activeLampId === 'helio-01' && (
        <HelioLampStudio activeLampId={activeLampId} onSelectLamp={handleSelectLamp} />
      )}

      {activeLampId === 'louver-01' && (
        <LouverLampStudio activeLampId={activeLampId} onSelectLamp={handleSelectLamp} />
      )}

      {activeLampId === 'elytra-k01' && (
        <ElytraLampStudio activeLampId={activeLampId} onSelectLamp={handleSelectLamp} />
      )}

      {activeLampId === 'sluse-01' && (
        <SluseLampStudio activeLampId={activeLampId} onSelectLamp={handleSelectLamp} />
      )}

      {activeLampId === 'lattice-01' && (
        <LatticeLampStudio activeLampId={activeLampId} onSelectLamp={handleSelectLamp} />
      )}
    </div>
  );
}
