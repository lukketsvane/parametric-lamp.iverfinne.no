export type LampId =
  | 'cowl-01'
  | 'kant-l01'
  | 'helio-01'
  | 'louver-01'
  | 'elytra-k01'
  | 'sluse-01'
  | 'lattice-01';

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
  {
    id: 'louver-01',
    code: 'LOUVER-01',
    title: 'Louver 01',
    materialSummary: 'Alu / Birch · 27 Parts',
  },
  {
    id: 'elytra-k01',
    code: 'ELYTRA-K01',
    title: 'Elytra K01',
    materialSummary: 'Anodized Alu / Bronze · 12 Parts',
  },
  {
    id: 'sluse-01',
    code: 'SLUSE-01',
    title: 'Sluse 01',
    materialSummary: 'Lacquer / Alu · 16 Parts',
  },
  {
    id: 'lattice-01',
    code: 'LATTICE-01',
    title: 'Lattice 01',
    materialSummary: 'Cobalt / Frost PETG · 32 Parts',
  },
] as const;

export function parseLampId(raw: string | null | undefined): LampId | null {
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase().replace(/^#/, '');
  const match = LAMP_CATALOG.find((entry) => entry.id === normalized);
  return match ? match.id : null;
}

export function getLampCatalogEntry(id: LampId): LampCatalogEntry {
  return LAMP_CATALOG.find((entry) => entry.id === id) ?? LAMP_CATALOG[0];
}

export function stepLampId(currentId: LampId, delta: number): LampId {
  const idx = LAMP_CATALOG.findIndex((entry) => entry.id === currentId);
  const safeIdx = idx >= 0 ? idx : 0;
  const nextIdx = (safeIdx + delta + LAMP_CATALOG.length) % LAMP_CATALOG.length;
  return LAMP_CATALOG[nextIdx].id;
}
