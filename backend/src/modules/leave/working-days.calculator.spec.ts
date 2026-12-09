import { describe, it, expect } from 'vitest';
import { WorkingDaysCalculator } from './working-days.calculator.js';

describe('WorkingDaysCalculator', () => {
  describe('Easter Sunday Algorithm', () => {
    it('computes correct Easter Sunday for multiple years', () => {
      // 2025: April 20
      const easter2025 = WorkingDaysCalculator.getEasterSunday(2025);
      expect(easter2025.toISOString().slice(0, 10)).toBe('2025-04-20');

      // 2026: April 5
      const easter2026 = WorkingDaysCalculator.getEasterSunday(2026);
      expect(easter2026.toISOString().slice(0, 10)).toBe('2026-04-05');

      // 2027: March 28
      const easter2027 = WorkingDaysCalculator.getEasterSunday(2027);
      expect(easter2027.toISOString().slice(0, 10)).toBe('2027-03-28');

      // 2028: April 16
      const easter2028 = WorkingDaysCalculator.getEasterSunday(2028);
      expect(easter2028.toISOString().slice(0, 10)).toBe('2028-04-16');
    });

    it('computes Easter-based variable holidays in Germany for 2026', () => {
      const holidays = WorkingDaysCalculator.getPublicHolidays(2026, 'DE-BY');

      // Karfreitag (Good Friday) = Easter - 2 days = 2026-04-03
      expect(holidays.get('2026-04-03')).toBe('Karfreitag');

      // Ostermontag (Easter Monday) = Easter + 1 day = 2026-04-06
      expect(holidays.get('2026-04-06')).toBe('Ostermontag');

      // Christi Himmelfahrt = Easter + 39 days = 2026-05-14
      expect(holidays.get('2026-05-14')).toBe('Christi Himmelfahrt');

      // Pfingstmontag = Easter + 50 days = 2026-05-25
      expect(holidays.get('2026-05-25')).toBe('Pfingstmontag');

      // Fronleichnam = Easter + 60 days = 2026-06-04 (Bavaria)
      expect(holidays.get('2026-06-04')).toBe('Fronleichnam');
    });

    it('includes German fixed holidays', () => {
      const holidays = WorkingDaysCalculator.getPublicHolidays(2026, 'DE-BY');

      expect(holidays.get('2026-01-01')).toBe('Neujahr');
      expect(holidays.get('2026-01-06')).toBe('Heilige Drei Könige');
      expect(holidays.get('2026-05-01')).toBe('Tag der Arbeit');
      expect(holidays.get('2026-10-03')).toBe('Tag der Deutschen Einheit');
      expect(holidays.get('2026-11-01')).toBe('Allerheiligen');
      expect(holidays.get('2026-12-25')).toBe('1. Weihnachtstag');
      expect(holidays.get('2026-12-26')).toBe('2. Weihnachtstag');
    });
  });

  describe('expandLeaveRequest', () => {
    it('handles single-day full request on a working day', () => {
      // 2026-06-08 is a Monday (not a holiday)
      const res = WorkingDaysCalculator.expandLeaveRequest('2026-06-08', '2026-06-08', 'full', 'full', 'DE-BY');
      expect(res.daysRequested).toBe(1.0);
      expect(res.allocations).toHaveLength(1);
      expect(res.allocations[0]).toEqual({
        day: '2026-06-08',
        part: 'full',
        days: 1.0,
        year: 2026,
      });
    });

    it('handles single-day morning half (am) request', () => {
      const res = WorkingDaysCalculator.expandLeaveRequest('2026-06-08', '2026-06-08', 'am', 'am', 'DE-BY');
      expect(res.daysRequested).toBe(0.5);
      expect(res.allocations).toHaveLength(1);
      expect(res.allocations[0].part).toBe('am');
      expect(res.allocations[0].days).toBe(0.5);
    });

    it('handles single-day afternoon half (pm) request', () => {
      const res = WorkingDaysCalculator.expandLeaveRequest('2026-06-08', '2026-06-08', 'pm', 'pm', 'DE-BY');
      expect(res.daysRequested).toBe(0.5);
      expect(res.allocations).toHaveLength(1);
      expect(res.allocations[0].part).toBe('pm');
    });

    it('omits weekends from allocations', () => {
      // 2026-06-12 (Fri) to 2026-06-15 (Mon)
      // Sat 2026-06-13 and Sun 2026-06-14 must be omitted
      const res = WorkingDaysCalculator.expandLeaveRequest('2026-06-12', '2026-06-15', 'full', 'full', 'DE-BY');
      expect(res.daysRequested).toBe(2.0); // Fri + Mon
      expect(res.allocations).toHaveLength(2);
      expect(res.allocations.map((a) => a.day)).toEqual(['2026-06-12', '2026-06-15']);
    });

    it('omits public holidays and handles half-day boundaries across holidays (AC-L5)', () => {
      // Easter 2026:
      // Thursday 2026-04-02: pm (0.5 working day)
      // Friday 2026-04-03: Karfreitag (Holiday, 0 days)
      // Saturday 2026-04-04: Weekend (0 days)
      // Sunday 2026-04-05: Weekend (0 days)
      // Monday 2026-04-06: Ostermontag (Holiday, 0 days)
      // Tuesday 2026-04-07: am (0.5 working day)
      // Total expected = 0.5 + 0.5 = 1.0 day!
      const res = WorkingDaysCalculator.expandLeaveRequest('2026-04-02', '2026-04-07', 'pm', 'am', 'DE-BY');
      expect(res.daysRequested).toBe(1.0);
      expect(res.allocations).toHaveLength(2);
      expect(res.allocations[0]).toEqual({
        day: '2026-04-02',
        part: 'pm',
        days: 0.5,
        year: 2026,
      });
      expect(res.allocations[1]).toEqual({
        day: '2026-04-07',
        part: 'am',
        days: 0.5,
        year: 2026,
      });
    });

    it('computes days across year boundary into separate years', () => {
      // 2026-12-30 (Wed) to 2027-01-05 (Tue)
      // Dec 30 (Wed): full (2026)
      // Dec 31 (Thu): full (2026) (unless company holiday, not German public holiday)
      // Jan 01 (Fri): Neujahr (Holiday, 0)
      // Jan 02 (Sat): Weekend (0)
      // Jan 03 (Sun): Weekend (0)
      // Jan 04 (Mon): full (2027)
      // Jan 05 (Tue): full (2027)
      const res = WorkingDaysCalculator.expandLeaveRequest('2026-12-30', '2027-01-05', 'full', 'full', 'DE-BY');
      expect(res.daysByYear.get(2026)).toBe(2.0); // Dec 30, 31
      expect(res.daysByYear.get(2027)).toBe(2.0); // Jan 4, 5
      expect(res.daysRequested).toBe(4.0);
    });
  });
});
