export type BillContextKind = 'informational' | 'cghs' | 'pmjay';
export type CityTier = 'X' | 'Y' | 'Z' | 'unknown';
export type Accreditation = 'nabh' | 'nonNabh' | 'superSpeciality' | 'unknown';

export interface BillRow {
  id?: string;
  serialNumber?: string | number;
  description: string;
  quantity: number | string;
  total: number | string;
  unitRate?: number;
  date?: string;
  [field: string]: unknown;
}

export interface AuditContext {
  cityTier: CityTier;
  accreditation: Accreditation;
  billContext: BillContextKind;
  treatmentDate: string;
  eligibleBeneficiary: 'yes' | 'no' | 'unsure';
  empanelledHospital: 'yes' | 'no' | 'unsure';
}

export interface BenchmarkItem {
  code: string;
  name: string;
  aliases?: string[];
  category?: string;
  compareDisabled?: boolean;
  includedComponents?: string[];
  rates?: Record<string, Record<string, number | undefined> | undefined>;
  page?: Record<string, number | undefined>;
  [field: string]: unknown;
}

export type DatasetMeta = Record<string, unknown>;

export interface MatchResult {
  item: BenchmarkItem | null;
  score: number;
  candidate: string;
  qualifierMismatch: boolean;
  matchLevel?: 'none' | 'matched' | 'possible';
  userConfirmed?: boolean;
}

export type AuditFlagType =
  | 'above-rate'
  | 'rate-ok'
  | 'repeat'
  | 'package-overlap'
  | 'possible-match'
  | 'qualifier-conflict'
  | 'no-rate'
  | 'unmatched'
  | 'context';

export interface AuditFlag {
  type: AuditFlagType;
  level: 'alert' | 'good' | 'info';
  title: string;
  detail: string;
  benchmarkRate?: number;
  billedUnitRate?: number;
  expectedTotal?: number;
  difference?: number;
  percent?: number;
}

export interface AuditItem {
  row: BillRow;
  match: MatchResult;
  flags: AuditFlag[];
}

export interface AuditSummary {
  lineCount: number;
  billTotal: number;
  aboveRate: number;
  repeats: number;
  overlap: number;
  noReference: number;
  flagged: number;
}

export interface AuditReport {
  items: AuditItem[];
  summary: AuditSummary;
  context: AuditContext;
}

export interface TesseractRecognition {
  data: {
    text?: string | null;
  };
}

export interface TesseractWorker {
  recognize(source: HTMLCanvasElement): Promise<TesseractRecognition>;
  terminate?: () => Promise<unknown>;
}

export interface AppState {
  rows: BillRow[];
  audit: AuditReport | null;
  confirmedMatches: Record<string, string>;
  tesseractWorker: TesseractWorker | null;
  processingToken: number;
  progressCallback: (percent: number) => void;
}
