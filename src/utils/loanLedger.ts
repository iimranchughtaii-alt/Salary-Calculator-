import type {
  EmployeeDetails,
  EmployeeWorkspace,
  LoanHistoryEntry,
  SavedSlipRecord,
} from '../types/payroll';
import { getPeriodOrder } from './calendarUtils';
import { formatCurrency, round2 } from './salaryMath';

export type LoanRowStatus = 'paid' | 'pending';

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
  return loanDeduction > 0 && isDeductionDateDueOrPast(deductionDate, todayIso)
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

  // 2. Overlay persisted workspace loanHistory entries (more authoritative than slip/period snapshots)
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

  // 3. Overlay current active workspace period live state
  const currentPeriodKey = (workspace.salaryConfig.periodId || '').trim();
  const currentTotalLoan = round2(Math.max(0, Number(workspace.salaryConfig.totalLoan) || 0));
  const currentDeduction = round2(Math.max(0, Number(workspace.salaryConfig.loanDeduction) || 0));
  const currentRemaining = round2(Math.max(0, currentTotalLoan - currentDeduction));

  if (currentPeriodKey && (currentTotalLoan > 0 || currentDeduction > 0 || byPeriod.has(currentPeriodKey))) {
    const existing = byPeriod.get(currentPeriodKey);
    if (currentTotalLoan > 0 || currentDeduction > 0) {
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

  const paidActualRows = rows.filter((r) => r.status === 'paid');
  const totalDeductedAllPeriods = round2(
    paidActualRows.reduce((sum, r) => sum + Math.max(0, r.loanDeduction), 0)
  );
  const deductionPeriodsCount = paidActualRows.length;

  const lastPaidRow = paidActualRows[paidActualRows.length - 1];
  // Original / cumulative principal covered across tracked history
  const firstOpening = rows.length > 0 ? rows[0].totalLoan : currentTotalLoan;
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

  // Build full installment schedule from full loan down to 0.00
  const scheduleRows: LoanSummaryRow[] = [...rows];
  const lastRow = rows[rows.length - 1];
  const lastDeductingRow = [...rows].reverse().find((r) => r.loanDeduction > 0);
  const installmentAmount = round2(
    currentDeduction > 0
      ? currentDeduction
      : lastDeductingRow
      ? lastDeductingRow.loanDeduction
      : 0
  );

  if (lastRow && lastRow.remainingLoan > 0 && installmentAmount > 0) {
    let rem = lastRow.remainingLoan;
    let cursorPeriodId = lastRow.periodId;
    let cursorMonth = lastRow.salaryMonth;
    let count = 0;

    while (rem > 0 && count < MAX_PROJECTED_INSTALLMENTS) {
      const nextPeriod = getNextPeriodId(cursorPeriodId, cursorMonth);
      if (!nextPeriod) break;
      const leftoverAfter = round2(rem - installmentAmount);
      const ded =
        rem <= installmentAmount || (leftoverAfter > 0 && leftoverAfter < installmentAmount)
          ? rem
          : installmentAmount;
      const nextRem = round2(Math.max(0, rem - ded));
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
        status: 'pending',
        deductionDate: formatDeductionDate(nextPeriod.periodId, nextPeriod.salaryMonth),
      });
      rem = nextRem;
      cursorPeriodId = nextPeriod.periodId;
      cursorMonth = nextPeriod.salaryMonth;
      count += 1;
    }
  }

  const paidInstallmentsCount = scheduleRows.filter((r) => r.status === 'paid').length;
  const pendingInstallmentsCount = scheduleRows.filter((r) => r.status === 'pending').length;

  return {
    rows,
    scheduleRows,
    totalPeriodsCount: rows.length,
    totalInstallmentsCount: scheduleRows.length,
    paidInstallmentsCount,
    pendingInstallmentsCount,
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
  const lines: string[] = [
    `*LOAN DEDUCTION SCHEDULE*`,
    `Name: ${employee.name || '-'}`,
    `Emp ID: ${employee.employeeId || '-'}`,
    `Total Loan: PKR ${formatCurrency(ledger.openingTotalLoan)}`,
    `Paid: ${ledger.paidInstallmentsCount} | Pending: ${ledger.pendingInstallmentsCount}`,
    `-----------------------------`,
  ];

  const items = ledger.scheduleRows.length > 0 ? ledger.scheduleRows : ledger.rows;
  if (items.length === 0) {
    lines.push('No loan deduction periods recorded yet.');
  } else {
    items.forEach((row, idx) => {
      const statusLabel = row.status === 'paid' ? 'PAID' : 'PENDING';
      const currentTag = row.isCurrent ? ' (Current)' : '';
      lines.push(
        `${idx + 1}. ${row.deductionDate}${currentTag} [${statusLabel}]: Loan ${formatCurrency(
          row.totalLoan
        )} | Ded -${formatCurrency(row.loanDeduction)} | Rem ${formatCurrency(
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
