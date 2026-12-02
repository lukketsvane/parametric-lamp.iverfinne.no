import type { ReactNode, RefObject } from 'react';
import { ChevronDown, Download, SlidersHorizontal } from 'lucide-react';
import type { LampId } from '../lamps/types';
import { LampSwitcherPill } from './LampSwitcherPill';

export function studioPillClass(active: boolean): string {
  return `rounded-full border px-3 py-1 text-xs transition-colors whitespace-nowrap shrink-0 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-white ${
    active
      ? 'border-white bg-white font-medium text-black'
      : 'border-white/25 bg-black text-white/75 hover:border-white/60 hover:text-white'
  }`;
}

interface StudioCapsuleProps {
  activeLampId: LampId;
  onSelectLamp: (id: LampId) => void;
  metaText: string;
  expanded: boolean;
  onToggleExpanded: () => void;
  onDownload: () => void;
  downloadLabel?: string;
  downloadTitle?: string;
  downloadExpanded?: boolean;
  ariaLabel?: string;
  testId?: string;
  containerRef?: RefObject<HTMLDivElement | null>;
  headerAbove?: ReactNode;
  children: ReactNode;
}

export function StudioCapsule({
  activeLampId,
  onSelectLamp,
  metaText,
  expanded,
  onToggleExpanded,
  onDownload,
  downloadLabel = 'Download STL',
  downloadTitle = 'Download STL',
  downloadExpanded,
  ariaLabel = 'Parametric Studio Controls',
  testId = 'studio-capsule',
  containerRef,
  headerAbove,
  children,
}: StudioCapsuleProps) {
  return (
    <div
      ref={containerRef}
      className="pointer-events-none fixed inset-x-0 bottom-5 z-20 flex flex-col items-center px-4"
      data-testid={testId}
      data-expanded={expanded ? 'true' : 'false'}
    >
      {headerAbove}

      <section
        aria-label={ariaLabel}
        className={`pointer-events-auto w-full border border-white/20 bg-black text-white transition-all duration-200 ${
          expanded
            ? 'studio-scroll max-h-[68vh] max-w-[520px] overflow-y-auto rounded-[26px] px-5 py-4'
            : 'max-w-[490px] rounded-full px-3.5 py-2.5'
        }`}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <LampSwitcherPill activeLampId={activeLampId} onSelectLamp={onSelectLamp} />
            <span className="truncate font-mono-tabular text-[11px] uppercase tracking-[0.08em] text-white/55">
              {metaText}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onDownload}
              aria-label={downloadLabel}
              title={downloadTitle}
              aria-expanded={downloadExpanded}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white text-black transition-opacity hover:opacity-85 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={onToggleExpanded}
              aria-expanded={expanded}
              aria-label={expanded ? 'Close controls' : 'Open controls'}
              title={expanded ? 'Close controls (H)' : 'Open controls (H)'}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/25 bg-black text-white transition-colors hover:border-white/60 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              {expanded ? (
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              ) : (
                <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {expanded && (
          <div className="mt-4 space-y-3.5 border-t border-white/15 pt-4">{children}</div>
        )}
      </section>
    </div>
  );
}

interface StudioControlRowProps {
  label: string;
  children: ReactNode;
}

export function StudioControlRow({ label, children }: StudioControlRowProps) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-16 shrink-0 text-[11px] uppercase tracking-[0.09em] text-white/55">
        {label}
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">{children}</div>
    </div>
  );
}

interface StudioSwitchRowProps {
  label: string;
  checked: boolean;
  onToggle: () => void;
}

export function StudioSwitchRow({ label, checked, onToggle }: StudioSwitchRowProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={onToggle}
      className="flex w-full items-center justify-between rounded-full border border-white/20 bg-black px-4 py-2 text-left transition-colors hover:border-white/60 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-white"
    >
      <span className="text-[11px] uppercase tracking-[0.09em] text-white/80">{label}</span>
      <span
        aria-hidden="true"
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
          checked ? 'border-white bg-white' : 'border-white/40 bg-black'
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
            checked ? 'translate-x-[17px] bg-black' : 'translate-x-[3px] bg-white'
          }`}
        />
      </span>
    </button>
  );
}

interface StudioSliderProps {
  id: string;
  label: string;
  displayValue: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
}

export function StudioSlider({
  id,
  label,
  displayValue,
  min,
  max,
  step,
  value,
  onChange,
}: StudioSliderProps) {
  return (
    <div className="min-w-0">
      <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] whitespace-nowrap">
        <label htmlFor={id} className="uppercase tracking-[0.08em] text-white/55">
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
        className="studio-slider w-full"
      />
    </div>
  );
}
