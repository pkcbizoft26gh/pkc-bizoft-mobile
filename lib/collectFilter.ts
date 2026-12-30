// Which unpaid bills the collector's list shows. Kept apart from the screen so it can be tested.

export type Schedule = 'all' | 'mid_month' | 'end_of_month'

type Bill = { days_overdue: number; due_date: string | null; billing_schedule?: string | null }

// "Not due yet" = a future due date and nothing overdue.
export function isNotDueYet(bill: Bill, today: string) {
  return bill.days_overdue <= 0 && !!bill.due_date && bill.due_date.slice(0, 10) > today
}

// The list hides bills that are not due yet, unless the collector asks for them under Mid-month or
// End of month. A search shows everything it matches.
export function filterBills<T extends Bill>(
  bills: T[],
  { schedule, notDue, searching, today }: { schedule: Schedule; notDue: boolean; searching: boolean; today: string },
) {
  const inCycle = (bill: T, cycle: Schedule) => cycle === 'all' || bill.billing_schedule === cycle
  const browse = bills.filter((bill) => searching || !isNotDueYet(bill, today))
  const cycleBills = bills.filter((bill) => inCycle(bill, schedule))
  const later = cycleBills.filter((bill) => isNotDueYet(bill, today))
  const showLater = notDue && !searching && schedule !== 'all'

  return {
    rows: showLater ? later : browse.filter((bill) => inCycle(bill, schedule)),
    // For the chips: how many bills each one shows.
    counts: {
      all: browse.length,
      mid_month: browse.filter((bill) => inCycle(bill, 'mid_month')).length,
      end_of_month: browse.filter((bill) => inCycle(bill, 'end_of_month')).length,
    },
    dueCount: cycleBills.length - later.length,
    notDueCount: later.length,
  }
}
