export type LampId = 'cowl-01' | 'kant-l01' | 'helio-01';

export interface LampCatalogEntry {
  id: LampId;
  code: string;
  title: string;
  materialSummary: string;
}

export const LAMP_CATALOG: readonly LampCatalogEntry[] = [
  {
    id: 'cowl-01',
    code: 'COWL-01',
    title: 'Cowl Waffle Lamp',
    materialSummary: 'Wood PLA · 25 Parts',
  },
  {
    id: 'kant-l01',
    code: 'KANT-L01',
    title: 'Kant Sheet-Metal Lamp',
    materialSummary: 'AISI 304 · 8 Parts',
  },
  {
    id: 'helio-01',
    code: 'HELIO-01',
    title: 'Helio Fin-01',
    materialSummary: 'Birch / PLA · Radial Fin',
  },
] as const;

export function parseLampId(raw: string | null | undefined): LampId | null {
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase().replace(/^#/, '');
  const match = LAMP_CATALOG.find((entry) => entry.id === normalized);
  return match ? match.id : null;
}
