import type {
  EmployeeDetails,
  EmployeeWorkspace,
  LoanHistoryEntry,
  SavedSlipRecord,
} from '../types/payroll';
import { getPeriodOrder } from './calendarUtils';
import { formatCurrency, round2 } from './salaryMath';

export type LoanRowStatus = 'paid' | 'pending' | 'skipped';

export interface LoanSummaryRow extends LoanHistoryEntry {
  isCurrent: boolean;
  isProjected: boolean;
  status: LoanRowStatus;
  deductionDate: string;
  hasUnsavedDifference?: boolean;
}

export interface LoanLedgerSummary {
  rows: LoanSummaryRow[];
  scheduleRows: LoanSummaryRow[];
  totalPeriodsCount: number;
  totalInstallmentsCount: number;
  paidInstallmentsCount: number;
  pendingInstallmentsCount: number;
  skippedInstallmentsCount: number;
  deductionPeriodsCount: number;
  openingTotalLoan: number;
  totalDeductedAllPeriods: number;
  currentRemainingLoan: number;
  repaidPercent: number;
}

const MAX_PROJECTED_INSTALLMENTS = 120;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function getDaysInMonth(year: number, month1Based: number): number {
  return new Date(year, month1Based, 0).getDate();
}

function getTodayIsoLocal(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

function parseDeductionDateToIso(deductionDate: string): string | null {
  const match = deductionDate.trim().match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (!match) return null;
  const [, dd, mm, yyyy] = match;
  return `${yyyy}-${mm}-${dd}`;
}

export function isDeductionDateDueOrPast(
  deductionDate: string,
  todayIso: string = getTodayIsoLocal()
): boolean {
  const dateIso = parseDeductionDateToIso(deductionDate);
  if (!dateIso) return false;
  return dateIso <= todayIso;
}

function resolveInstallmentStatus(
  loanDeduction: number,
  deductionDate: string,
  todayIso: string
): LoanRowStatus {
  if (loanDeduction <= 0) {
    return 'skipped';
  }
  return isDeductionDateDueOrPast(deductionDate, todayIso)
    ? 'paid'
    : 'pending';
}

/**
 * Computes the salary/deduction payout date from a biweekly period ID:
 * - Period 01-15-MM-YYYY -> paid on 22nd of the SAME month: "22-MM-YYYY"
 * - Period 16-30/31-MM-YYYY -> paid on 7th of the NEXT month: "07-NEXT_MM-NEXT_YYYY"
 */
export function formatDeductionDate(periodId: string, salaryMonth?: string): string {
  const clean = periodId.trim();
  const match = clean.match(/^(\d{1,2})-(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (match) {
    const startDay = Number(match[1]);
    const month = Number(match[3]);
    const year = Number(match[4]);
    if (year >= 1900 && month >= 1 && month <= 12) {
      if (startDay <= 15) {
        return `22-${pad2(month)}-${year}`;
      }
      const nextMonth = month === 12 ? 1 : month + 1;
      const nextYear = month === 12 ? year + 1 : year;
      return `07-${pad2(nextMonth)}-${nextYear}`;
    }
  }
  if (salaryMonth && /^\d{4}-\d{2}$/.test(salaryMonth.trim())) {
    const [yStr, mStr] = salaryMonth.trim().split('-');
    const year = Number(yStr);
    const month = Number(mStr);
    if (year >= 1900 && month >= 1 && month <= 12) {
      if (clean.startsWith('16')) {
        const nextMonth = month === 12 ? 1 : month + 1;
        const nextYear = month === 12 ? year + 1 : year;
        return `07-${pad2(nextMonth)}-${nextYear}`;
      }
      return `22-${pad2(month)}-${year}`;
    }
  }
  return clean;
}

export function buildPeriodIdFromMonthHalf(
  salaryMonth: string,
  half: 'first' | 'second'
): string | null {
  if (!/^\d{4}-\d{2}$/.test(salaryMonth.trim())) return null;
  const [yStr, mStr] = salaryMonth.trim().split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  if (year < 1900 || month < 1 || month > 12) return null;
  if (half === 'first') {
    return `01-15-${pad2(month)}-${year}`;
  }
  const lastDay = getDaysInMonth(year, month);
  return `16-${pad2(lastDay)}-${pad2(month)}-${year}`;
}

export function parsePeriodIdToMonthHalf(
  periodId: string,
  fallbackMonth?: string
): { salaryMonth: string; half: 'first' | 'second' } | null {
  const clean = periodId.trim();
  const match = clean.match(/^(\d{1,2})-(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (match) {
    const startDay = Number(match[1]);
    const month = Number(match[3]);
    const year = Number(match[4]);
    if (year >= 1900 && month >= 1 && month <= 12) {
      return {
        salaryMonth: `${year}-${pad2(month)}`,
        half: startDay >= 16 ? 'second' : 'first',
      };
    }
  }
  if (fallbackMonth && /^\d{4}-\d{2}$/.test(fallbackMonth.trim())) {
    return {
      salaryMonth: fallbackMonth.trim(),
      half: clean.startsWith('16') ? 'second' : 'first',
    };
  }
  return null;
}

/**
 * Converts a 1st-installment salary payout date (7th or 22nd of payoutMonth)
 * into its corresponding biweekly period ID:
 * - 22-MM-YYYY -> "01-15-MM-YYYY" (same month)
 * - 07-MM-YYYY -> "16-LAST-PREV_MM-PREV_YYYY" (previous month)
 */
export function buildPeriodIdFromSalaryDate(
  payoutMonth: string,
  payoutDay: 7 | 22
): string | null {
  if (!/^\d{4}-\d{2}$/.test(payoutMonth.trim())) return null;
  const [yStr, mStr] = payoutMonth.trim().split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  if (year < 1900 || month < 1 || month > 12) return null;

  if (payoutDay === 22) {
    return `01-15-${pad2(month)}-${year}`;
  }

  const prevMonth = month === 1 ? 12 : month - 1;
  const prevYear = month === 1 ? year - 1 : year;
  const lastDay = getDaysInMonth(prevYear, prevMonth);
  return `16-${pad2(lastDay)}-${pad2(prevMonth)}-${prevYear}`;
}

/**
 * Converts a biweekly period ID back into its salary payout month (YYYY-MM)
 * and payout day (7 or 22).
 */
export function parsePeriodIdToSalaryDate(
  periodId: string,
  fallbackMonth?: string
): { salaryMonth: string; salaryDay: 7 | 22 } | null {
  const formatted = formatDeductionDate(periodId, fallbackMonth);
  const match = formatted.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (!match) return null;
  const [, dd, mm, yyyy] = match;
  return {
    salaryMonth: `${yyyy}-${mm}`,
    salaryDay: dd === '07' ? 7 : 22,
  };
}

export function generateLoanScheduleEntries(
  startPeriodId: string,
  totalLoan: number,
  installmentAmount: number,
  recordedAt: string = new Date().toISOString()
): LoanHistoryEntry[] {
  const cleanPeriod = startPeriodId.trim();
  const cleanTotal = round2(Math.max(0, Number(totalLoan) || 0));
  const cleanInst = round2(Math.max(0, Number(installmentAmount) || 0));
  if (!cleanPeriod || cleanTotal <= 0) return [];

  const startMeta = parsePeriodIdToMonthHalf(cleanPeriod);
  let cursorPeriodId = cleanPeriod;
  let cursorMonth = startMeta?.salaryMonth;

  if (cleanInst <= 0) {
    return [
      {
        periodId: cursorPeriodId,
        salaryMonth: cursorMonth,
        totalLoan: cleanTotal,
        loanDeduction: 0,
        remainingLoan: cleanTotal,
        recordedAt,
        source: 'manual',
      },
    ];
  }

  const entries: LoanHistoryEntry[] = [];
  let rem = cleanTotal;

  while (rem > 0 && entries.length < MAX_PROJECTED_INSTALLMENTS) {
    const ded = computeInstallmentDeduction(rem, cleanInst);
    const nextRem = round2(Math.max(0, rem - ded));
    entries.push({
      periodId: cursorPeriodId,
      salaryMonth: cursorMonth,
      totalLoan: rem,
      loanDeduction: ded,
      remainingLoan: nextRem,
      recordedAt,
      source: 'manual',
    });
    rem = nextRem;
    if (rem <= 0) break;
    const nextPeriod = getNextPeriodId(cursorPeriodId, cursorMonth);
    if (!nextPeriod) break;
    cursorPeriodId = nextPeriod.periodId;
    cursorMonth = nextPeriod.salaryMonth;
  }

  return entries;
}

export function getRegularInstallmentAmount(entries: LoanHistoryEntry[], fallback = 0): number {
  const counts = new Map<number, number>();
  for (const e of entries) {
    const ded = round2(Math.max(0, Number(e.loanDeduction) || 0));
    if (ded > 0 && e.remainingLoan > 0) {
      counts.set(ded, (counts.get(ded) || 0) + 1);
    }
  }
  if (counts.size === 0) {
    for (const e of entries) {
      const ded = round2(Math.max(0, Number(e.loanDeduction) || 0));
      if (ded > 0) {
        counts.set(ded, (counts.get(ded) || 0) + 1);
      }
    }
  }
  let bestVal = 0;
  let bestCount = 0;
  for (const [val, count] of counts.entries()) {
    if (count > bestCount || (count === bestCount && val > bestVal)) {
      bestVal = val;
      bestCount = count;
    }
  }
  return bestVal > 0 ? bestVal : round2(Math.max(0, fallback));
}

/**
 * Updates one single period's deduction (0 = skip, partial, or extra/double)
 * and recalculates all subsequent periods down to 0.00 while preserving
 * earlier periods and any other previously skipped periods.
 */
export function recalculateLoanScheduleFromPeriod(
  currentSchedule: LoanHistoryEntry[],
  targetPeriodId: string,
  newDeduction: number,
  recordedAt: string = new Date().toISOString()
): LoanHistoryEntry[] {
  const cleanTarget = targetPeriodId.trim();
  if (!cleanTarget) return currentSchedule;

  const sorted = currentSchedule
    .slice()
    .sort(
      (a, b) =>
        getPeriodSortKey(a.periodId, a.salaryMonth) -
        getPeriodSortKey(b.periodId, b.salaryMonth)
    );
  if (sorted.length === 0) return sorted;

  const regularInst = getRegularInstallmentAmount(sorted, newDeduction);
  const targetKey = getPeriodSortKey(cleanTarget);
  const existingSkippedKeys = new Set(
    sorted
      .filter((e) => e.loanDeduction <= 0 && e.periodId.trim() !== cleanTarget)
      .map((e) => getPeriodSortKey(e.periodId, e.salaryMonth))
  );

  const before: LoanHistoryEntry[] = [];
  for (const entry of sorted) {
    const key = getPeriodSortKey(entry.periodId, entry.salaryMonth);
    if (key < targetKey) {
      before.push({ ...entry, source: 'manual' });
    }
  }

  let rem =
    before.length > 0
      ? round2(Math.max(0, before[before.length - 1].remainingLoan))
      : round2(Math.max(0, sorted[0].totalLoan));

  const targetMeta = parsePeriodIdToMonthHalf(cleanTarget);
  const appliedDed = round2(Math.min(rem, Math.max(0, Number(newDeduction) || 0)));
  const afterTargetRem = round2(Math.max(0, rem - appliedDed));

  const result: LoanHistoryEntry[] = [
    ...before,
    {
      periodId: cleanTarget,
      salaryMonth: targetMeta?.salaryMonth,
      totalLoan: rem,
      loanDeduction: appliedDed,
      remainingLoan: afterTargetRem,
      recordedAt,
      source: 'manual',
    },
  ];

  rem = afterTargetRem;
  if (rem <= 0 || regularInst <= 0) {
    return result;
  }

  let cursorPeriodId = cleanTarget;
  let cursorMonth = targetMeta?.salaryMonth;

  while (rem > 0 && result.length < MAX_PROJECTED_INSTALLMENTS) {
    const nextPeriod = getNextPeriodId(cursorPeriodId, cursorMonth);
    if (!nextPeriod) break;
    const nextKey = getPeriodSortKey(nextPeriod.periodId, nextPeriod.salaryMonth);
    const isSkipped = existingSkippedKeys.has(nextKey);
    const ded = isSkipped ? 0 : computeInstallmentDeduction(rem, regularInst);
    const nextRem = round2(Math.max(0, rem - ded));

    result.push({
      periodId: nextPeriod.periodId,
      salaryMonth: nextPeriod.salaryMonth,
      totalLoan: rem,
      loanDeduction: ded,
      remainingLoan: nextRem,
      recordedAt,
      source: 'manual',
    });

    rem = nextRem;
    cursorPeriodId = nextPeriod.periodId;
    cursorMonth = nextPeriod.salaryMonth;
  }

  return result;
}

function computeInstallmentDeduction(rem: number, installmentAmount: number): number {
  const leftoverAfter = round2(rem - installmentAmount);
  return rem <= installmentAmount || (leftoverAfter > 0 && leftoverAfter < installmentAmount)
    ? rem
    : installmentAmount;
}

export function previewPastPeriodLoanSchedule(
  periodId: string,
  totalLoan: number,
  installmentAmount: number,
  today: Date = new Date()
): {
  firstDeductionDate: string;
  totalInstallments: number;
  paidCount: number;
  pendingCount: number;
  paidAmount: number;
  remainingBalance: number;
  lastDeductionDate: string;
} {
  const todayIso = getTodayIsoLocal(today);
  const cleanTotal = round2(Math.max(0, Number(totalLoan) || 0));
  const cleanInst = round2(Math.max(0, Number(installmentAmount) || 0));
  const firstDeductionDate = formatDeductionDate(periodId);

  if (!periodId.trim() || cleanTotal <= 0) {
    return {
      firstDeductionDate,
      totalInstallments: 0,
      paidCount: 0,
      pendingCount: 0,
      paidAmount: 0,
      remainingBalance: cleanTotal,
      lastDeductionDate: firstDeductionDate,
    };
  }

  let rem = cleanTotal;
  let cursorPeriodId = periodId.trim();
  let totalInstallments = 0;
  let paidCount = 0;
  let pendingCount = 0;
  let paidAmount = 0;
  let lastDeductionDate = firstDeductionDate;

  if (cleanInst <= 0) {
    const status = resolveInstallmentStatus(0, firstDeductionDate, todayIso);
    return {
      firstDeductionDate,
      totalInstallments: 1,
      paidCount: status === 'paid' ? 1 : 0,
      pendingCount: status === 'pending' ? 1 : 0,
      paidAmount: 0,
      remainingBalance: cleanTotal,
      lastDeductionDate: firstDeductionDate,
    };
  }

  while (rem > 0 && totalInstallments < MAX_PROJECTED_INSTALLMENTS) {
    const ded = computeInstallmentDeduction(rem, cleanInst);
    const nextRem = round2(Math.max(0, rem - ded));
    const deductionDate = formatDeductionDate(cursorPeriodId);
    const status = resolveInstallmentStatus(ded, deductionDate, todayIso);

    totalInstallments += 1;
    lastDeductionDate = deductionDate;
    if (status === 'paid') {
      paidCount += 1;
      paidAmount = round2(paidAmount + ded);
    } else {
      pendingCount += 1;
    }

    rem = nextRem;
    if (rem <= 0) break;
    const nextPeriod = getNextPeriodId(cursorPeriodId);
    if (!nextPeriod) break;
    cursorPeriodId = nextPeriod.periodId;
  }

  return {
    firstDeductionDate,
    totalInstallments,
    paidCount,
    pendingCount,
    paidAmount,
    remainingBalance: round2(Math.max(0, cleanTotal - paidAmount)),
    lastDeductionDate,
  };
}

/**
 * Advances a biweekly periodId to the immediately following half-month period.
 */
export function getNextPeriodId(
  periodId: string,
  salaryMonth?: string
): { periodId: string; salaryMonth: string } | null {
  const clean = periodId.trim();
  const match = clean.match(/^(\d{1,2})-(\d{1,2})-(\d{1,2})-(\d{4})$/);
  let startDay = 1;
  let month = 0;
  let year = 0;

  if (match) {
    startDay = Number(match[1]);
    month = Number(match[3]);
    year = Number(match[4]);
  } else if (salaryMonth && /^\d{4}-\d{2}$/.test(salaryMonth.trim())) {
    const [yStr, mStr] = salaryMonth.trim().split('-');
    year = Number(yStr);
    month = Number(mStr);
    startDay = clean.startsWith('16') ? 16 : 1;
  } else {
    return null;
  }

  if (year < 1900 || month < 1 || month > 12) return null;

  if (startDay <= 15) {
    const lastDay = getDaysInMonth(year, month);
    return {
      periodId: `16-${pad2(lastDay)}-${pad2(month)}-${year}`,
      salaryMonth: `${year}-${pad2(month)}`,
    };
  }

  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  return {
    periodId: `01-15-${pad2(nextMonth)}-${nextYear}`,
    salaryMonth: `${nextYear}-${pad2(nextMonth)}`,
  };
}

/**
 * Computes a numeric chronological sort key from periodId (e.g. "01-15-11-2026" or "16-30-11-2026")
 * falling back to salaryMonth + half-month indicator.
 */
export function getPeriodSortKey(periodId: string, salaryMonth?: string): number {
  const match = periodId.trim().match(/^(\d{1,2})-(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (match) {
    const startDay = Number(match[1]);
    const month = Number(match[3]);
    const year = Number(match[4]);
    if (year >= 1900 && month >= 1 && month <= 12) {
      return year * 24 + month * 2 + (startDay >= 16 ? 1 : 0);
    }
  }
  if (salaryMonth) {
    const isSecond = periodId.trim().startsWith('16');
    return getPeriodOrder(salaryMonth, isSecond);
  }
  return 0;
}

export function upsertLoanHistoryList(
  history: LoanHistoryEntry[] = [],
  entry: LoanHistoryEntry
): LoanHistoryEntry[] {
  const key = entry.periodId.trim();
  if (!key) return history;
  const normalized: LoanHistoryEntry = {
    ...entry,
    periodId: key,
    totalLoan: round2(Math.max(0, Number(entry.totalLoan) || 0)),
    loanDeduction: round2(Math.max(0, Number(entry.loanDeduction) || 0)),
    remainingLoan: round2(
      Math.max(
        0,
        Number.isFinite(entry.remainingLoan)
          ? entry.remainingLoan
          : Math.max(0, (Number(entry.totalLoan) || 0) - (Number(entry.loanDeduction) || 0))
      )
    ),
  };

  const filtered = history.filter((item) => item.periodId.trim() !== key);
  const next = [...filtered, normalized];
  next.sort(
    (a, b) =>
      getPeriodSortKey(a.periodId, a.salaryMonth) -
      getPeriodSortKey(b.periodId, b.salaryMonth)
  );
  return next;
}

export function buildLoanSummary(
  workspace: EmployeeWorkspace,
  savedSlips: SavedSlipRecord[] = [],
  today: Date = new Date()
): LoanLedgerSummary {
  const todayIso = getTodayIsoLocal(today);
  const byPeriod = new Map<string, LoanSummaryRow>();
  const empId = workspace.employee.id;

  const hasManualLoanPlan = (workspace.loanHistory || []).some(
    (item) => item.source === 'manual'
  );

  // When no unified manual loan plan is active, seed from savedSlips & periodRecords as before.
  // When a manual loan plan exists, skip old stale slip/period snapshots so they never break the schedule.
  if (!hasManualLoanPlan) {
    // 1. Seed from savedSlips for this employee (oldest first so newer overwrite if duplicated)
    const matchingSlips = savedSlips
      .filter((s) => s.employee.id === empId)
      .slice()
      .reverse();

    for (const slip of matchingSlips) {
      const periodKey = (slip.salaryConfig.periodId || '').trim();
      if (!periodKey) continue;
      const totalLoan = round2(Math.max(0, Number(slip.salaryConfig.totalLoan) || 0));
      const loanDeduction = round2(Math.max(0, Number(slip.salaryConfig.loanDeduction) || 0));
      if (totalLoan <= 0 && loanDeduction <= 0) continue;

      const deductionDate = formatDeductionDate(periodKey, slip.salaryConfig.salaryMonth);
      byPeriod.set(periodKey, {
        periodId: periodKey,
        salaryMonth: slip.salaryConfig.salaryMonth,
        totalLoan,
        loanDeduction,
        remainingLoan: round2(Math.max(0, totalLoan - loanDeduction)),
        recordedAt: slip.savedAt,
        source: 'slip',
        isCurrent: false,
        isProjected: false,
        status: resolveInstallmentStatus(loanDeduction, deductionDate, todayIso),
        deductionDate,
      });
    }

    // 1b. Overlay saved periodRecords snapshots so closed cycles with loan data are always included
    for (const snap of Object.values(workspace.periodRecords || {})) {
      const periodKey = (snap.periodId || snap.salaryConfig?.periodId || '').trim();
      if (!periodKey || !snap.salaryConfig) continue;
      const totalLoan = round2(Math.max(0, Number(snap.salaryConfig.totalLoan) || 0));
      const loanDeduction = round2(Math.max(0, Number(snap.salaryConfig.loanDeduction) || 0));
      if (totalLoan <= 0 && loanDeduction <= 0) continue;

      const salaryMonth = snap.salaryMonth || snap.salaryConfig.salaryMonth;
      const deductionDate = formatDeductionDate(periodKey, salaryMonth);
      byPeriod.set(periodKey, {
        periodId: periodKey,
        salaryMonth,
        totalLoan,
        loanDeduction,
        remainingLoan: round2(Math.max(0, totalLoan - loanDeduction)),
        recordedAt: snap.savedAt || workspace.updatedAt || new Date().toISOString(),
        source: 'saved',
        isCurrent: false,
        isProjected: false,
        status: resolveInstallmentStatus(loanDeduction, deductionDate, todayIso),
        deductionDate,
      });
    }
  }

  // 2. Overlay persisted workspace loanHistory entries (authoritative schedule)
  for (const item of workspace.loanHistory || []) {
    const periodKey = (item.periodId || '').trim();
    if (!periodKey) continue;
    const totalLoan = round2(Math.max(0, Number(item.totalLoan) || 0));
    const loanDeduction = round2(Math.max(0, Number(item.loanDeduction) || 0));
    const deductionDate = formatDeductionDate(periodKey, item.salaryMonth);
    byPeriod.set(periodKey, {
      ...item,
      periodId: periodKey,
      totalLoan,
      loanDeduction,
      remainingLoan: round2(Math.max(0, Number(item.remainingLoan) || 0)),
      isCurrent: false,
      isProjected: false,
      status: resolveInstallmentStatus(loanDeduction, deductionDate, todayIso),
      deductionDate,
    });
  }

  // 3. Mark current active workspace period; only overlay raw salaryConfig when no manual plan owns the schedule
  const currentPeriodKey = (workspace.salaryConfig.periodId || '').trim();
  const currentTotalLoan = round2(Math.max(0, Number(workspace.salaryConfig.totalLoan) || 0));
  const currentDeduction = round2(Math.max(0, Number(workspace.salaryConfig.loanDeduction) || 0));
  const currentRemaining = round2(Math.max(0, currentTotalLoan - currentDeduction));

  if (currentPeriodKey) {
    const existing = byPeriod.get(currentPeriodKey);
    if (hasManualLoanPlan) {
      if (existing) {
        byPeriod.set(currentPeriodKey, {
          ...existing,
          isCurrent: true,
        });
      }
    } else if (currentTotalLoan > 0 || currentDeduction > 0) {
      const deductionDate = formatDeductionDate(
        currentPeriodKey,
        workspace.salaryConfig.salaryMonth
      );
      byPeriod.set(currentPeriodKey, {
        periodId: currentPeriodKey,
        salaryMonth: workspace.salaryConfig.salaryMonth,
        totalLoan: currentTotalLoan,
        loanDeduction: currentDeduction,
        remainingLoan: currentRemaining,
        recordedAt: workspace.updatedAt || new Date().toISOString(),
        source: existing?.source || 'saved',
        isCurrent: true,
        isProjected: false,
        status: resolveInstallmentStatus(currentDeduction, deductionDate, todayIso),
        deductionDate,
      });
    } else if (existing) {
      const deductionDate = formatDeductionDate(currentPeriodKey, existing.salaryMonth);
      byPeriod.set(currentPeriodKey, {
        ...existing,
        isCurrent: true,
        isProjected: false,
        status: resolveInstallmentStatus(existing.loanDeduction, deductionDate, todayIso),
        deductionDate,
      });
    }
  }

  const rows = Array.from(byPeriod.values()).sort((a, b) => {
    const ka = getPeriodSortKey(a.periodId, a.salaryMonth);
    const kb = getPeriodSortKey(b.periodId, b.salaryMonth);
    if (ka !== kb) return ka - kb;
    return a.recordedAt.localeCompare(b.recordedAt);
  });

  // Determine regular installment amount for gap filling & future schedule projection
  const lastDeductingRow = [...rows].reverse().find((r) => r.loanDeduction > 0);
  const installmentAmount = round2(
    currentDeduction > 0
      ? currentDeduction
      : lastDeductingRow
      ? lastDeductingRow.loanDeduction
      : 0
  );

  // Build full installment schedule starting from the earliest recorded period down to 0.00.
  // Any missing intermediate periods between two recorded rows are filled automatically,
  // and every installment whose salary/deduction date is on or before today is marked Paid.
  const scheduleRows: LoanSummaryRow[] = [];
  let projectedCount = 0;

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    scheduleRows.push(row);

    const nextRecorded = rows[i + 1];
    if (nextRecorded && row.remainingLoan > 0 && installmentAmount > 0) {
      const targetKey = getPeriodSortKey(nextRecorded.periodId, nextRecorded.salaryMonth);
      let rem = row.remainingLoan;
      let cursorPeriodId = row.periodId;
      let cursorMonth = row.salaryMonth;

      while (rem > 0 && projectedCount < MAX_PROJECTED_INSTALLMENTS) {
        const nextPeriod = getNextPeriodId(cursorPeriodId, cursorMonth);
        if (!nextPeriod) break;
        const nextKey = getPeriodSortKey(nextPeriod.periodId, nextPeriod.salaryMonth);
        if (nextKey >= targetKey) break;

        const ded = computeInstallmentDeduction(rem, installmentAmount);
        const nextRem = round2(Math.max(0, rem - ded));
        const deductionDate = formatDeductionDate(nextPeriod.periodId, nextPeriod.salaryMonth);
        scheduleRows.push({
          periodId: nextPeriod.periodId,
          salaryMonth: nextPeriod.salaryMonth,
          totalLoan: rem,
          loanDeduction: ded,
          remainingLoan: nextRem,
          recordedAt: '',
          source: undefined,
          isCurrent: false,
          isProjected: true,
          status: resolveInstallmentStatus(ded, deductionDate, todayIso),
          deductionDate,
        });
        rem = nextRem;
        cursorPeriodId = nextPeriod.periodId;
        cursorMonth = nextPeriod.salaryMonth;
        projectedCount += 1;
      }
    }
  }

  const lastRow = rows[rows.length - 1];
  if (lastRow && lastRow.remainingLoan > 0 && installmentAmount > 0) {
    let rem = lastRow.remainingLoan;
    let cursorPeriodId = lastRow.periodId;
    let cursorMonth = lastRow.salaryMonth;

    while (rem > 0 && projectedCount < MAX_PROJECTED_INSTALLMENTS) {
      const nextPeriod = getNextPeriodId(cursorPeriodId, cursorMonth);
      if (!nextPeriod) break;
      const ded = computeInstallmentDeduction(rem, installmentAmount);
      const nextRem = round2(Math.max(0, rem - ded));
      const deductionDate = formatDeductionDate(nextPeriod.periodId, nextPeriod.salaryMonth);
      scheduleRows.push({
        periodId: nextPeriod.periodId,
        salaryMonth: nextPeriod.salaryMonth,
        totalLoan: rem,
        loanDeduction: ded,
        remainingLoan: nextRem,
        recordedAt: '',
        source: undefined,
        isCurrent: false,
        isProjected: true,
        status: resolveInstallmentStatus(ded, deductionDate, todayIso),
        deductionDate,
      });
      rem = nextRem;
      cursorPeriodId = nextPeriod.periodId;
      cursorMonth = nextPeriod.salaryMonth;
      projectedCount += 1;
    }
  }

  // Compute all KPIs from the full schedule so past-period installments due <= today are counted as Paid
  const paidScheduleRows = scheduleRows.filter((r) => r.status === 'paid');
  const paidInstallmentsCount = paidScheduleRows.length;
  const skippedInstallmentsCount = scheduleRows.filter((r) => r.status === 'skipped').length;
  const pendingInstallmentsCount = scheduleRows.filter((r) => r.status === 'pending').length;
  const totalDeductedAllPeriods = round2(
    paidScheduleRows.reduce((sum, r) => sum + Math.max(0, r.loanDeduction), 0)
  );
  const deductionPeriodsCount = paidInstallmentsCount;

  const lastPaidRow = paidScheduleRows[paidScheduleRows.length - 1];
  const firstOpening = scheduleRows.length > 0 ? scheduleRows[0].totalLoan : currentTotalLoan;
  const currentRemainingLoan = lastPaidRow
    ? lastPaidRow.remainingLoan
    : firstOpening > 0
    ? firstOpening
    : currentTotalLoan;

  const cumulativeTotal = round2(totalDeductedAllPeriods + currentRemainingLoan);
  const openingTotalLoan = round2(Math.max(firstOpening, cumulativeTotal, currentTotalLoan));

  const denominator = totalDeductedAllPeriods + currentRemainingLoan;
  const repaidPercent =
    denominator > 0 ? Math.min(100, round2((totalDeductedAllPeriods / denominator) * 100)) : 0;

  return {
    rows,
    scheduleRows,
    totalPeriodsCount: rows.length,
    totalInstallmentsCount: paidInstallmentsCount + pendingInstallmentsCount,
    paidInstallmentsCount,
    pendingInstallmentsCount,
    skippedInstallmentsCount,
    deductionPeriodsCount,
    openingTotalLoan,
    totalDeductedAllPeriods,
    currentRemainingLoan,
    repaidPercent,
  };
}

export function buildWhatsAppLoanSummaryText(
  employee: EmployeeDetails,
  ledger: LoanLedgerSummary
): string {
  const skippedPart =
    ledger.skippedInstallmentsCount > 0 ? ` | Skipped: ${ledger.skippedInstallmentsCount}` : '';
  const lines: string[] = [
    `*LOAN DEDUCTION SCHEDULE*`,
    `Name: ${employee.name || '-'}`,
    `Emp ID: ${employee.employeeId || '-'}`,
    `Total Loan: PKR ${formatCurrency(ledger.openingTotalLoan)}`,
    `Paid: ${ledger.paidInstallmentsCount}${skippedPart} | Pending: ${ledger.pendingInstallmentsCount}`,
    `-----------------------------`,
  ];

  const items = ledger.scheduleRows.length > 0 ? ledger.scheduleRows : ledger.rows;
  if (items.length === 0) {
    lines.push('No loan deduction periods recorded yet.');
  } else {
    let installmentNo = 0;
    items.forEach((row) => {
      const isSkipped = row.status === 'skipped';
      const prefix = isSkipped ? '•' : `${++installmentNo}.`;
      const statusLabel =
        row.status === 'paid'
          ? 'PAID'
          : isSkipped
          ? 'SKIPPED'
          : 'PENDING';
      const currentTag = row.isCurrent ? ' (Current)' : '';
      lines.push(
        `${prefix} ${row.deductionDate}${currentTag} [${statusLabel}]: Loan ${formatCurrency(
          row.totalLoan
        )} | Ded ${isSkipped ? '0.00' : `-${formatCurrency(row.loanDeduction)}`} | Rem ${formatCurrency(
          row.remainingLoan
        )}`
      );
    });
  }

  lines.push(
    `-----------------------------`,
    `Total Deducted (${ledger.paidInstallmentsCount} Paid): PKR ${formatCurrency(
      ledger.totalDeductedAllPeriods
    )}`,
    `*Current Remaining Loan: PKR ${formatCurrency(ledger.currentRemainingLoan)}*`
  );

  return lines.join('\n');
}
