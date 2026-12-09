import { DayPart } from './leave.types.js';

export interface DayAllocationPlan {
  day: string; // YYYY-MM-DD
  part: DayPart;
  days: number; // 0.5 or 1.0
  year: number;
}

export interface WorkingDaysExpansion {
  daysRequested: number;
  allocations: DayAllocationPlan[];
  daysByYear: Map<number, number>;
}

export class WorkingDaysCalculator {
  /**
   * Computes Easter Sunday for a given Gregorian year using the Meeus/Jones/Butcher algorithm.
   */
  static getEasterSunday(year: number): Date {
    const a = year % 19;
    const b = Math.floor(year / 100);
    const c = year % 100;
    const d = Math.floor(b / 4);
    const e = b % 4;
    const f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4);
    const k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31); // 3 = March, 4 = April
    const day = ((h + l - 7 * m + 114) % 31) + 1;

    // Date months are 0-indexed in JS
    return new Date(Date.UTC(year, month - 1, day));
  }

  /**
   * Returns a Set of ISO date strings (YYYY-MM-DD) for public holidays in a given year and region.
   * Default region is 'DE-BY' (Bavaria, Germany).
   */
  static getPublicHolidays(year: number, region: string = 'DE-BY'): Map<string, string> {
    const holidays = new Map<string, string>();
    const reg = region.toUpperCase();

    const fmt = (d: Date) => d.toISOString().slice(0, 10);
    const addDays = (base: Date, days: number): Date => {
      const res = new Date(base.getTime());
      res.setUTCDate(res.getUTCDate() + days);
      return res;
    };

    // 1. Fixed German holidays (Nationwide)
    holidays.set(`${year}-01-01`, 'Neujahr');
    holidays.set(`${year}-05-01`, 'Tag der Arbeit');
    holidays.set(`${year}-10-03`, 'Tag der Deutschen Einheit');
    holidays.set(`${year}-12-25`, '1. Weihnachtstag');
    holidays.set(`${year}-12-26`, '2. Weihnachtstag');

    // 2. Variable Easter-based holidays (Nationwide)
    const easter = this.getEasterSunday(year);
    holidays.set(fmt(addDays(easter, -2)), 'Karfreitag');
    holidays.set(fmt(addDays(easter, 1)), 'Ostermontag');
    holidays.set(fmt(addDays(easter, 39)), 'Christi Himmelfahrt');
    holidays.set(fmt(addDays(easter, 50)), 'Pfingstmontag');

    // 3. Regional holidays
    // Heilige Drei Könige (BW, BY, ST)
    if (['DE-BY', 'DE-BW', 'DE-ST', 'BY', 'BW', 'ST'].some((r) => reg.includes(r))) {
      holidays.set(`${year}-01-06`, 'Heilige Drei Könige');
    }

    // Fronleichnam (Easter + 60 days) (BW, BY, HE, NW, RP, SL)
    if (['DE-BY', 'DE-BW', 'DE-HE', 'DE-NW', 'DE-RP', 'DE-SL', 'BY', 'BW', 'HE', 'NW', 'RP', 'SL'].some((r) => reg.includes(r))) {
      holidays.set(fmt(addDays(easter, 60)), 'Fronleichnam');
    }

    // Allerheiligen (Nov 1) (BW, BY, NW, RP, SL)
    if (['DE-BY', 'DE-BW', 'DE-NW', 'DE-RP', 'DE-SL', 'BY', 'BW', 'NW', 'RP', 'SL'].some((r) => reg.includes(r))) {
      holidays.set(`${year}-11-01`, 'Allerheiligen');
    }

    // Reformationstag (Oct 31) (BB, HB, HH, MV, NI, SH, SN, ST, TH)
    if (['DE-BB', 'DE-HB', 'DE-HH', 'DE-MV', 'DE-NI', 'DE-SH', 'DE-SN', 'DE-ST', 'DE-TH'].some((r) => reg.includes(r))) {
      holidays.set(`${year}-10-31`, 'Reformationstag');
    }

    return holidays;
  }

  /**
   * Expands a leave request range into specific working day allocations.
   * Filters out weekends (Sat/Sun) and public holidays.
   */
  static expandLeaveRequest(
    startDateStr: string,
    endDateStr: string,
    firstDayPart: DayPart,
    lastDayPart: DayPart,
    region: string = 'DE-BY',
    customHolidays?: Set<string>,
  ): WorkingDaysExpansion {
    const allocations: DayAllocationPlan[] = [];
    const daysByYear = new Map<number, number>();

    const start = new Date(`${startDateStr}T00:00:00Z`);
    const end = new Date(`${endDateStr}T00:00:00Z`);

    // Cache holiday maps by year
    const holidayCache = new Map<number, Map<string, string>>();
    const getHolidaysForYear = (yr: number) => {
      let m = holidayCache.get(yr);
      if (!m) {
        m = this.getPublicHolidays(yr, region);
        holidayCache.set(yr, m);
      }
      return m;
    };

    const isSingleDay = startDateStr === endDateStr;
    const cur = new Date(start.getTime());

    while (cur <= end) {
      const curStr = cur.toISOString().slice(0, 10);
      const dayOfWeek = cur.getUTCDay(); // 0 = Sun, 6 = Sat
      const year = cur.getUTCFullYear();

      // Skip weekends
      const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
      const holidays = getHolidaysForYear(year);
      const isHoliday = holidays.has(curStr) || (customHolidays?.has(curStr) ?? false);

      if (!isWeekend && !isHoliday) {
        let part: DayPart = 'full';
        let days = 1.0;

        if (isSingleDay) {
          part = firstDayPart;
          days = part === 'full' ? 1.0 : 0.5;
        } else if (curStr === startDateStr) {
          part = firstDayPart;
          days = part === 'full' ? 1.0 : 0.5;
        } else if (curStr === endDateStr) {
          part = lastDayPart;
          days = part === 'full' ? 1.0 : 0.5;
        } else {
          part = 'full';
          days = 1.0;
        }

        allocations.push({
          day: curStr,
          part,
          days,
          year,
        });

        const currentYearDays = daysByYear.get(year) ?? 0;
        daysByYear.set(year, Number((currentYearDays + days).toFixed(1)));
      }

      cur.setUTCDate(cur.getUTCDate() + 1);
    }

    const totalDays = Number(
      allocations.reduce((acc, curr) => acc + curr.days, 0).toFixed(1),
    );

    return {
      daysRequested: totalDays,
      allocations,
      daysByYear,
    };
  }
}
