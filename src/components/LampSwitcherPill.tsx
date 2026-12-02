import { LAMP_CATALOG, type LampId } from '../lamps/types';

interface LampSwitcherPillProps {
  activeLampId: LampId;
  onSelectLamp: (id: LampId) => void;
}

export function LampSwitcherPill({ activeLampId, onSelectLamp }: LampSwitcherPillProps) {
  return (
    <select
      aria-label="Select lamp model"
      data-testid="lamp-switcher"
      value={activeLampId}
      onChange={(e) => onSelectLamp(e.target.value as LampId)}
      className="cursor-pointer rounded-full border border-white/25 bg-black px-3.5 py-1.5 font-mono-tabular text-[11px] font-medium uppercase tracking-[0.1em] text-white transition-colors hover:border-white/60 focus:border-white focus:outline-none shrink-0"
    >
      {LAMP_CATALOG.map((lamp) => (
        <option key={lamp.id} value={lamp.id} className="bg-black text-white">
          {lamp.code}
        </option>
      ))}
    </select>
  );
}
