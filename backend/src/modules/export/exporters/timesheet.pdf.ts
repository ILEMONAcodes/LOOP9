import { createHash } from 'node:crypto';
import PDFDocument from 'pdfkit';
import type { LeaveRow, TimeSummaryRow } from '../export.contracts.js';
import { localDateOf } from '../local-date.utils.js';

/** Timesheet row view annotated for the PDF layout (AC-E2). */
export interface TimesheetPdfParams {
  employeeName: string;
  personnelNumber: string | null;
  userId: string;
  periodStart: string;
  periodEnd: string;
  timezone: string;
  dailyTargetMinutes: number;
  rows: TimeSummaryRow[];
  /** Entries that participate in a correction chain (status/supersedes). */
  correctedEntryIds: Set<string>;
  leaveRows: LeaveRow[];
}

export interface TimesheetPdfResult {
  buffer: Buffer;
  fileName: string;
  contentType: string;
  /** SHA-256 over the canonical source snapshot (see integration report). */
  sourceSha256: string;
}

const LABELS: Record<string, string> = {
  work: 'Arbeit',
  travel: 'Fahrt',
  break: 'Pause',
};

/**
 * PDF timesheet (ARCHITECTURE §8.5, AC-E2): lists every (non-voided) active
 * segment of the period — corrected entries marked, open entries marked
 * incomplete — plus totals vs target, leave days, unverified marker (boolean
 * only), signature block and revision proof via document footer hash.
 */
export function buildTimesheetPdf(params: TimesheetPdfParams): Promise<TimesheetPdfResult> {
  const sourceSha256 = sha256(canonicalSourceJson(params));

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve({ buffer: Buffer.concat(chunks), fileName: `timesheet_${params.userId}_${params.periodStart.slice(0, 7)}.pdf`, contentType: 'application/pdf', sourceSha256 }));
    doc.on('error', (error: Error) => reject(error));

    const scope = `${params.periodStart} bis ${params.periodEnd}`;
    doc.fontSize(16).text('Arbeitszeitnachweis', { align: 'left' });
    doc.fontSize(10)
      .moveDown(0.5)
      .text(`Mitarbeiter: ${params.employeeName}  ·  Personalnummer: ${params.personnelNumber ?? '—'}  ·  Zeitraum: ${scope}`)
      .text(`Zeitzone: ${params.timezone}  ·  Tagessoll: ${params.dailyTargetMinutes} min`)
      .moveDown();

    // Daily table (activity ordered), clipped rows are attributed to their
    // company-local start day.
    const dayRows = new Map<string, { work: number; travel: number; break: number; lines: string[] }>();
    for (const row of params.rows) {
      const day = localDateOf(new Date(row.startedAt), params.timezone);
      const bucket = dayRows.get(day) ?? { work: 0, travel: 0, break: 0, lines: [] };
      const seconds = row.durationSeconds ?? 0;
      if (row.type === 'work') bucket.work += seconds;
      if (row.type === 'travel') bucket.travel += seconds;
      if (row.type === 'break') bucket.break += seconds;

      const corrected = params.correctedEntryIds.has(row.entryId);
      const incomplete = row.endedAt === null;
      const verified = row.type === 'work' && row.projectId !== null && !row.isVerifiedOnsite
        ? ' · unbestätigt (Geofence)'
        : '';
      bucket.lines.push(
        `${row.startedAt.slice(11, 16)}–${row.endedAt === null ? 'offen' : row.endedAt.slice(11, 16)}`
        + ` ${LABELS[row.type] ?? row.type}`
        + ` (Projekt: ${row.projectName ?? '— ohne Projekt —'})`
        + `${corrected ? ' · korrigiert' : ''}${incomplete ? ' · unvollständig' : ''}${verified}`,
      );
      dayRows.set(day, bucket);
    }

    if (dayRows.size === 0) {
      doc.fontSize(10).text('Keine Einträge im Zeitraum.');
    }
    for (const [day, bucket] of [...dayRows.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
      doc
        .fontSize(11)
        .text(day, { continued: false })
        .fontSize(9)
        .text(bucket.lines.join('\n'))
        .text(`Arbeit ${(bucket.work / 3600).toFixed(2)} h · Fahrt ${(bucket.travel / 3600).toFixed(2)} h · Pause ${(bucket.break / 3600).toFixed(2)} h`)
        .moveDown(0.4);
    }

    const totalWork = params.rows.filter((row) => row.type === 'work').reduce((sum, row) => sum + (row.durationSeconds ?? 0), 0);
    const totalTravel = params.rows.filter((row) => row.type === 'travel').reduce((sum, row) => sum + (row.durationSeconds ?? 0), 0);
    const workTargetSeconds = params.dailyTargetMinutes * 60 * workingDays(params.periodStart, params.periodEnd);

    doc.moveDown();
    doc.fontSize(11).text(
      `Summe Arbeit: ${(totalWork / 3600).toFixed(2)} h · Soll: ${(workTargetSeconds / 3600).toFixed(2)} h · Spare: ${(((totalWork - workTargetSeconds) / 3600)).toFixed(2)} h · Fahrt: ${(totalTravel / 3600).toFixed(2)} h`,
    );
    if (params.leaveRows.length) {
      doc.text(`Urlaub/Fehlzeiten: ${params.leaveRows.length} Tag(e/Teile)`).text(
        params.leaveRows.map((row) => `${row.day} ${row.part} (${row.type})`).join('; '),
      );
    }

    doc.moveDown(1.5);
    doc.fontSize(9).text('Unterschrift Mitarbeiter: ____________________     Freigabe Manager: ____________________', { lineGap: 4 });
    doc.text(`Dokumenten-Prüfsumme (SHA-256 der Quelldaten, Revision): ${sourceSha256}`, { lineGap: 2 });
    doc.text('Kein rechtsgültiges Dokument; Bestätigung/Freigabe ist betrieblich (PRD A7).');

    doc.end();
  });
}

function workingDays(periodStart: string, periodEnd: string): number {
  const days: number = Math.round((Date.parse(`${periodEnd}T00:00:00Z`) - Date.parse(`${periodStart}T00:00:00Z`)) / 86_400_000) + 1;
  let count = 0;
  for (let i = 0; i < days; i += 1) {
    const weekday = new Date(Date.parse(`${periodStart}T00:00:00Z`) + i * 86_400_000).getUTCDay();
    if (weekday !== 0 && weekday !== 6) count += 1;
  }
  return count;
}

function canonicalSourceJson(params: TimesheetPdfParams): string {
  return JSON.stringify({
    employee: params.employeeName,
    userId: params.userId,
    period: [params.periodStart, params.periodEnd],
    rows: params.rows,
    leaveRows: params.leaveRows,
  });
}

export function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}
