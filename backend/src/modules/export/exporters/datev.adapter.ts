import type { RateRow, TimeSummaryRow } from '../export.contracts.js';
import { sha256 } from './timesheet.pdf.js';

export interface ExportedFile {
  content: Buffer;
  fileName: string;
  contentType: string;
  sha256: string;
}

export interface DatevExportInput {
  periodStart: string;
  periodEnd: string;
  rows: TimeSummaryRow[];
  rates: RateRow[];
  /** Owner has explicitly accepted incomplete data (recorded in params). */
  includeIncomplete: boolean;
}

export interface DatevPreconditionIssue {
  code: 'EXPORT_PRECONDITION_FAILED' | 'EXPORT_MISSING_PERSONNEL_NUMBER';
  message: string;
}

export interface DatevExportResult {
  file: ExportedFile;
  warnings: string[];
  formatVersion: string;
}

/**
 * DATEV adapter interface (Arch §8.5). Layouts, encoding, wage-type mapping and
 * header data come from official DATEV documentation and the payroll provider
 * [PRD Q1, VERIFY]. Production payloads must not be invented before those
 * specs arrive; implementations above produce the layout-neutral, validated
 * fact rows and mark output as UNVERIFIED until a provider test import passes.
 */
export interface DatevAdapter {
  readonly formatId: 'datev_lodas' | 'datev_lug';
  /** The official DATEV format version per LODAS / Lohn und Gehalt [VERIFY]. */
  readonly formatVersion: string;
  export(input: DatevExportInput): Promise<DatevExportResult>;
}

export interface EmployeePrecondition {
  userId: string;
  personnelNumber: string | null;
  hasOpenEntries: boolean;
  needsReview: boolean;
}

export function checkPreconditions(
  employees: EmployeePrecondition[],
  includeIncomplete: boolean,
): DatevPreconditionIssue[] {
  const issues: DatevPreconditionIssue[] = [];
  for (const employee of employees) {
    if (employee.personnelNumber === null) {
      issues.push({
        code: 'EXPORT_MISSING_PERSONNEL_NUMBER',
        message: `Employee ${employee.userId} has no personnel number (DATEV requirement)`,
      });
    }
    if ((employee.hasOpenEntries || employee.needsReview) && !includeIncomplete) {
      issues.push({
        code: 'EXPORT_PRECONDITION_FAILED',
        message: `Employee ${employee.userId} has open or needs_review time entries`,
      });
    }
  }
  return issues;
}

/**
 * Layout-neutral intermediate payload: fact rows validated against the C9
 * contract so any final layout adapter (once specs exist) maps from a stable
 * source. Not a DATEV file yet — see class doc block.
 */
export class LodasAdapter implements DatevAdapter {
  readonly formatId = 'datev_lodas' as const;
  readonly formatVersion = 'unverified-lodas-pending-spec';

  async export(input: DatevExportInput): Promise<DatevExportResult> {
    const factRows = input.rows
      .filter((row) => row.type !== 'break')
      .map((row) => ({
        personnelNumber: null as string | null,
        userId: row.userId,
        entryId: row.entryId,
        type: row.type,
        projectId: row.projectId,
        startedAt: row.startedAt,
        endedAt: row.endedAt,
        durationSeconds: row.durationSeconds,
      }));
    const warnings = ['EXPORT_DATEV_LAYOUT_UNVERIFIED'];
    return {
      file: {
        content: Buffer.from(JSON.stringify({ format: this.formatId, formatVersion: this.formatVersion, factRows }, null, 2), 'utf8'),
        fileName: `datev_lodas_${input.periodStart}_${input.periodEnd}.json`,
        contentType: 'application/json',
        sha256: '',
      },
      warnings,
      formatVersion: this.formatVersion,
    };
  }
}

export class LugAdapter implements DatevAdapter {
  readonly formatId = 'datev_lug' as const;
  readonly formatVersion = 'unverified-lug-pending-spec';

  async export(input: DatevExportInput): Promise<DatevExportResult> {
    const factRows = input.rates.map((rate) => ({
      personnelNumber: null as string | null,
      userId: rate.userId,
      laborRatePerHour: rate.laborRatePerHour,
      travelRatePerHour: rate.travelRatePerHour,
      validFrom: rate.validFrom,
      validTo: rate.validTo,
    }));
    return {
      file: {
        content: Buffer.from(JSON.stringify({ format: this.formatId, formatVersion: this.formatVersion, factRows }, null, 2), 'utf8'),
        fileName: `datev_lug_${input.periodStart}_${input.periodEnd}.json`,
        contentType: 'application/json',
        sha256: '',
      },
      warnings: ['EXPORT_DATEV_LAYOUT_UNVERIFIED'],
      formatVersion: this.formatVersion,
    };
  }
}

export function hashExportedFile(file: ExportedFile): string {
  return sha256(file.content.toString('utf8'));
}
