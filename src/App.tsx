import { useCallback, useEffect, useState } from 'react';
import { CowlLampStudio } from './lamps/CowlLampStudio';
import { HelioLampStudio } from './lamps/HelioLampStudio';
import { KantLampStudio } from './lamps/KantLampStudio';
import { parseLampId, type LampId } from './lamps/types';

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
    const onHashChange = () => {
      const parsed = parseLampId(window.location.hash);
      if (parsed) setActiveLampId(parsed);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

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
    </div>
  );
}
