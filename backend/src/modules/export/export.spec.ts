import { EXPORT_WARNINGS } from './export.contracts.js';
import { buildJobCostCsv, formatDecimal } from './exporters/jobcost.csv.js';
import { companyLocalDayWindow, localDateOf } from './local-date.utils.js';
import type { RateRow, TimeSummaryRow } from './export.contracts.js';

const BERLIN = 'Europe/Berlin';

function entry(overrides: Partial<TimeSummaryRow>): TimeSummaryRow {
  return {
    entryId: 'entry-1',
    userId: 'user-1',
    shiftId: 'shift-1',
    type: 'work',
    projectId: 'project-1',
    projectName: 'Site A',
    startedAt: '2026-03-02T08:00:00.000Z',
    endedAt: '2026-03-02T16:00:00.000Z',
    durationSeconds: 28_800,
    isVerifiedOnsite: true,
    status: 'active',
    ...overrides,
  };
}

function rateRow(overrides: Partial<RateRow>): RateRow {
  return {
    userId: 'user-1',
    laborRatePerHour: '45.50',
    travelRatePerHour: '30.00',
    validFrom: '2026-01-01',
    validTo: null,
    ...overrides,
  };
}

describe('Job-costing CSV (AC-E1, BR-X1, FR-EXP-3)', () => {
  it('reconciles totals to the cent/second with sums rounded once', () => {
    // Segments of odd lengths: 1h and 30min 20s → 5420 s = 1.505555…
    const rows = [
      entry({ entryId: 'e1', durationSeconds: 3600, startedAt: '2026-03-02T08:00:00.000Z' }),
      entry({ entryId: 'e2', durationSeconds: 1820, startedAt: '2026-03-02T09:00:00.000Z' }),
    ];
    const clipped = new Map([[ 'e1', 3600 ], [ 'e2', 1820 ]]);
    const result = buildJobCostCsv({
      periodStart: '2026-03-02',
      periodEnd: '2026-03-02',
      rows,
      rates: [rateRow({ laborRatePerHour: '45.50' })],
      clippedSecondsByEntry: clipped,
      materials: undefined,
    });

    const lines = result.content.replace('﻿', '').trim().split('\n');
    // Per-user bucket: total seconds 5420 → hours rounded once to 2 decimals.
    const dataLine = lines[1]!.split(';');
    expect(dataLine[4]).toBe('1,51');           // 5420/3600 = 1.5055… → 1,51
    expect(dataLine[6]).toBe('68,50');          // (5420/3600) × 45.50 = 68.5027… → 68,50
    expect(lines.at(-1)!.startsWith('TOTAL;')).toBe(true);
  });

  it('keeps labor and travel buckets separate and formats German decimals', () => {
    const rows = [
      entry({ entryId: 'e1', type: 'work', durationSeconds: 7200 }),
      entry({ entryId: 'e2', type: 'travel', durationSeconds: 3600, projectId: 'project-1' }),
    ];
    const clipped = new Map([[ 'e1', 7200 ], [ 'e2', 3600 ]]);
    const result = buildJobCostCsv({
      periodStart: '2026-03-02',
      periodEnd: '2026-03-02',
      rows,
      rates: [rateRow({})],
      clippedSecondsByEntry: clipped,
      materials: undefined,
    });

    const lines = result.content.replace('﻿', '').trim().split('\n');
    const labor = lines.find((line) => line.includes('labor'))!;
    const travel = lines.find((line) => line.includes('travel'))!;
    expect(labor.split(';')[4]).toBe('2,00');
    expect(labor.split(';')[6]).toBe('91,00');
    expect(travel.split(';')[4]).toBe('1,00');
    expect(travel.split(';')[6]).toBe('30,00');
  });

  it('excludes break and project-less work with explicit warnings', () => {
    const rows = [
      entry({ entryId: 'e1', type: 'work', durationSeconds: 3600, projectId: null, projectName: null }),
      entry({ entryId: 'e2', type: 'work', durationSeconds: 3600 }),
      entry({ entryId: 'e3', type: 'break', durationSeconds: 1800, projectId: null }),
    ];
    const clipped = new Map([[ 'e1', 3600 ], [ 'e2', 3600 ], [ 'e3', 1800 ]]);
    const result = buildJobCostCsv({
      periodStart: '2026-03-02',
      periodEnd: '2026-03-02',
      rows,
      rates: [rateRow({})],
      clippedSecondsByEntry: clipped,
      materials: undefined,
    });

    const lines = result.content.replace('﻿', '').trim().split('\n');
    // Only one billed bucket (the project-bound hour); no zero-filled substitutes.
    expect(lines.filter((line) => line.split(';')[2] === 'labor')).toHaveLength(1);
    expect(result.warnings).toContain(EXPORT_WARNINGS.PROJECTLESS_WORK_EXCLUDED);
    expect(result.warnings).toContain(EXPORT_WARNINGS.BREAK_EXCLUDED);
  });

  it('warns EXPORT_MISSING_RATE and exports empty cost rather than zero (BR-X1)', () => {
    const rows = [entry({ entryId: 'e1', userId: 'user-9', durationSeconds: 3600 })];
    const result = buildJobCostCsv({
      periodStart: '2026-03-02',
      periodEnd: '2026-03-02',
      rows,
      rates: [],
      clippedSecondsByEntry: new Map([['e1', 3600]]),
      materials: undefined,
    });

    const line = result.content.replace('﻿', '').trim().split('\n').find((l) => l.includes('labor'))!;
    expect(line.split(';')[5]).toBe('');
    expect(line.split(';')[6]).toBe('');
    expect(result.warnings).toContain(EXPORT_WARNINGS.MISSING_RATE);
  });

  it('always warns EXPORT_MATERIALS_UNAVAILABLE while Materials has no owner (PRD Q2)', () => {
    const result = buildJobCostCsv({
      periodStart: '2026-03-02',
      periodEnd: '2026-03-02',
      rows: [entry({})],
      rates: [rateRow({})],
      clippedSecondsByEntry: new Map([['entry-1', 3600]]),
      materials: undefined,
    });
    expect(result.warnings).toContain(EXPORT_WARNINGS.MATERIALS_UNAVAILABLE);
  });

  it('writes a UTF-8 BOM, semicolon separators and decimal commas', () => {
    const result = buildJobCostCsv({
      periodStart: '2026-03-02',
      periodEnd: '2026-03-02',
      rows: [entry({})],
      rates: [rateRow({})],
      clippedSecondsByEntry: new Map([['entry-1', 3600]]),
      materials: undefined,
    });
    expect(result.content.charCodeAt(0)).toBe(0xFEFF);
    expect(result.content).toContain(';');
    expect(formatDecimal(1234.5)).toBe('1234,50');
  });
});

describe('Company-local day windows (C4/NFR-8)', () => {
  it('derives UTC bounds for a Europe/Berlin period covering the DST switch', () => {
    const window = companyLocalDayWindow('2026-03-01', BERLIN, '2026-03-31');
    // 2026-03-01 00:00 CET (UTC+1) == 2026-02-28T23:00Z
    expect(window.startUtc.toISOString()).toBe('2026-02-28T23:00:00.000Z');
    // 2026-04-01 00:00 CEST (UTC+2) == 2026-03-31T22:00Z (DST began 2026-03-29)
    expect(window.endUtc.toISOString()).toBe('2026-03-31T22:00:00.000Z');
    expect(window.days).toHaveLength(31);
  });

  it('buckets segments by their company-local calendar day', () => {
    // 2026-03-31T23:30Z is 2026-04-01 01:30 in Berlin.
    expect(localDateOf(new Date('2026-03-31T23:30:00.000Z'), BERLIN)).toBe('2026-04-01');
  });
});
