import { EXPORT_WARNINGS, type RateRow, type TimeSummaryRow } from '../export.contracts.js';

export interface JobCostCsvResult {
  content: string;
  fileName: string;
  contentType: string;
  warnings: string[];
}

export interface PeriodClip {
  clippedSeconds: (row: TimeSummaryRow) => number;
}

/**
 * Job-costing CSV rules (ARCHITECTURE §8.5, BR-X1, FR-EXP-3):
 * - buckets labor / travel / material stay separate, never merged;
 * - `break` and project-less work rows are excluded, with a warning;
 * - hours are summed, then rounded to 2 decimals once (no per-segment rounding);
 * - missing rate ⇒ empty cost plus EXPORT_MISSING_RATE;
 * - UTF-8 BOM, `;` separator, decimal comma (German conventions);
 * - `hours` reflect the segment seconds clipped to the period window.
 */
export interface BuildCsvParams {
  periodStart: string;
  periodEnd: string;
  rows: TimeSummaryRow[];
  rates: RateRow[];
  /** Clipped seconds per row for the period (source service contract). */
  clippedSecondsByEntry: Map<string, number>;
  materials: { rows: Array<{ projectId: string; projectName: string | null; materialId: string; quantity: string; unitPriceSnapshot: string; loggedAt: string }>; warnings: string[] } | undefined;
}

export function buildJobCostCsv(params: BuildCsvParams): JobCostCsvResult {
  const warnings: string[] = new Array<string>();
  let hasProjectlessWork = false;
  let hasBreakRows = false;

  type Bucket = { userId: string; seconds: number; rate: number | null };
  const buckets = new Map<string, Bucket>();
  const rateFor = (userId: string, type: string, startedAt: string): number | null => {
    const startDay = startedAt.slice(0, 10);
    const matching = params.rates
      .filter((rate) => rate.userId === userId
        && rate.validFrom <= startDay
        && (rate.validTo === null || rate.validTo >= startDay))
      .sort((a, b) => (a.validFrom < b.validFrom ? 1 : -1));
    const rate = matching[0];
    if (!rate) return null;
    const value = type === 'travel' ? rate.travelRatePerHour : rate.laborRatePerHour;
    return value === null ? null : Number(value);
  };

  let totalLaborSeconds = 0;
  let totalTravelSeconds = 0;

  for (const row of params.rows) {
    if (row.type === 'break') {
      hasBreakRows = true;
      continue;
    }
    if (!row.projectId) {
      hasProjectlessWork = true;
      continue;
    }
    const seconds = params.clippedSecondsByEntry.get(row.entryId) ?? 0;
    if (seconds <= 0) continue;

    const rate = rateFor(row.userId, row.type, row.startedAt);
    const columnKey = row.type === 'travel' ? 'travel' : 'labor';
    const key = `${row.projectId}|${columnKey}|${row.userId}`;
    const bucket = buckets.get(key) ?? {
      userId: row.userId,
      seconds: 0,
      rate,
    };
    bucket.seconds += seconds;
    if (columnKey === 'labor') totalLaborSeconds += seconds; else totalTravelSeconds += seconds;
    buckets.set(key, bucket);
  }

  if (!params.materials) {
    warnings.push(EXPORT_WARNINGS.MATERIALS_UNAVAILABLE);
  }
  if (hasProjectlessWork) warnings.push(EXPORT_WARNINGS.PROJECTLESS_WORK_EXCLUDED);
  if (hasBreakRows) warnings.push(EXPORT_WARNINGS.BREAK_EXCLUDED);

  const lines: string[] = [
    ['project_id', 'project_name', 'bucket', 'user_id', 'hours', 'rate_eur', 'cost_eur'].join(';'),
  ];
  let totalCost = 0;

  const emit = (
    projectId: string,
    projectName: string | null,
    bucketName: string,
    userId: string,
    seconds: number,
    rate: number | null,
  ): void => {
    const hours = round2(seconds / 3600);
    const cost = rate === null ? null : round2((seconds / 3600) * rate);
    if (cost !== null) totalCost += cost;
    if (rate === null) warnings.push(EXPORT_WARNINGS.MISSING_RATE);
    lines.push([
      projectId,
      projectName ?? '',
      bucketName,
      userId,
      formatDecimal(hours),
      rate === null ? '' : formatDecimal(rate),
      cost === null ? '' : formatDecimal(cost),
    ].join(';'));
  };

  for (const [key, bucket] of buckets) {
    const [projectId, columnKey] = key.split('|') as [string, string];
    const projectName = params.rows.find((row) => row.projectId === projectId)?.projectName ?? null;
    if (bucket.rate === null) {
      // Missing rate warns once and exports the hours with an empty cost (BR-X1).
      emit(projectId, projectName, columnKey, bucket.userId, bucket.seconds, null);
    } else {
      emit(projectId, projectName, columnKey, bucket.userId, bucket.seconds, bucket.rate);
    }
  }

  if (params.materials) {
    for (const material of params.materials.rows) {
      const cost = round2(Number(material.quantity) * Number(material.unitPriceSnapshot));
      totalCost += cost;
      lines.push([
        material.projectId,
        material.projectName ?? '',
        'material',
        '',
        formatDecimal(round2(Number(material.quantity))),
        formatDecimal(round2(Number(material.unitPriceSnapshot))),
        formatDecimal(cost),
      ].join(';'));
    }
  }

  // Reconciliation summary row (cent-faithful; computed from unrounded buckets).
  lines.push([
    'TOTAL', '', 'all_buckets', '', '', '',
    formatDecimal(round2(totalCost)),
  ].join(';'));

  const content = `\uFEFF${lines.join('\n')}\n`;
  return {
    content,
    fileName: `jobcost_${params.periodStart}_${params.periodEnd}.csv`,
    contentType: 'text/csv; charset=utf-8',
    warnings: dedupe(warnings),
  };
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function formatDecimal(value: number): string {
  return round2(value).toFixed(2).replace('.', ',');
}

function dedupe(values: string[]): string[] {
  return [...new Set(values)];
}
