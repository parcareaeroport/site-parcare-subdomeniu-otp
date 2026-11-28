const MONTH_LABELS = ["Ian", "Feb", "Mar", "Apr", "Mai", "Iun", "Iul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const MAX_MONTHS = 36

const INCLUDED_STATUSES = new Set([
  "confirmed_paid",
  "confirmed_pay_on_site",
  "expired",
  "confirmed",
  "paid",
  "confirmed_test",
])

export type OccupancyHistoryBooking = {
  startDate?: string | null
  endDate?: string | null
  status?: string | null
}

export type OccupancyHistoryMonth = {
  month: string
  label: string
  percent: number
  days: number
}

export type OccupancyHistory = {
  from: string
  to: string
  capacity: number
  months: OccupancyHistoryMonth[]
}

export type OccupancyPeriod =
  | { ok: true; from: string; to: string }
  | { ok: false; error: string }

function monthSpan(from: string, to: string) {
  const [fromYear, fromMonth] = from.split("-").map(Number)
  const [toYear, toMonth] = to.split("-").map(Number)
  return (toYear - fromYear) * 12 + (toMonth - fromMonth) + 1
}

export function parseOccupancyPeriod(from: string, to: string): OccupancyPeriod {
  if (!MONTH_PATTERN.test(from) || !MONTH_PATTERN.test(to)) {
    return { ok: false, error: "Alege o perioadă validă, de forma an-lună." }
  }
  if (from > to) {
    return { ok: false, error: "Luna de început este după luna de sfârșit." }
  }
  if (monthSpan(from, to) > MAX_MONTHS) {
    return { ok: false, error: "Perioada poate avea cel mult 36 de luni." }
  }
  return { ok: true, from, to }
}

export function occupancyMonthLabel(month: string) {
  const [year, monthIndex] = month.split("-").map(Number)
  return `${MONTH_LABELS[monthIndex - 1]} ${year}`
}

function addMonths(month: string, count: number) {
  const [year, monthIndex] = month.split("-").map(Number)
  const date = new Date(Date.UTC(year, monthIndex - 1 + count, 1))
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`
}

function daysInMonth(month: string) {
  const [year, monthIndex] = month.split("-").map(Number)
  return new Date(Date.UTC(year, monthIndex, 0)).getUTCDate()
}

function nextDay(iso: string) {
  const [year, month, day] = iso.split("-").map(Number)
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10)
}

function validDate(value: string) {
  if (!DATE_PATTERN.test(value)) return false
  const [year, month, day] = value.split("-").map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

function monthsBetween(from: string, to: string) {
  const months: string[] = []
  for (let month = from; month <= to; month = addMonths(month, 1)) months.push(month)
  return months
}

function roundPercent(value: number) {
  return Math.round(value * 10) / 10
}

/** Average daily reservation occupancy for each whole month in the period.
 * A stay counts on every calendar day from startDate through endDate.
 * Each day is capped at 100% of the current spot limit, then the month is the mean of its days.
 */
export function calculateMonthlyOccupancy(
  bookings: OccupancyHistoryBooking[],
  capacity: number,
  from: string,
  to: string,
): OccupancyHistory {
  const period = parseOccupancyPeriod(from, to)
  if (!period.ok) throw new Error(period.error)

  const spots = Number.isFinite(capacity) && capacity > 0 ? capacity : 0
  const periodStart = `${period.from}-01`
  const periodEndDay = String(daysInMonth(period.to)).padStart(2, "0")
  const periodEnd = `${period.to}-${periodEndDay}`
  const counts = new Map<string, number>()

  for (const booking of bookings) {
    if (!INCLUDED_STATUSES.has(String(booking.status || ""))) continue
    const start = String(booking.startDate || "")
    if (!validDate(start)) continue
    const rawEnd = String(booking.endDate || "")
    const end = validDate(rawEnd) && rawEnd >= start ? rawEnd : start
    if (end < periodStart || start > periodEnd) continue
    const fromDay = start < periodStart ? periodStart : start
    const toDay = end > periodEnd ? periodEnd : end
    for (let day = fromDay; day <= toDay; day = nextDay(day)) {
      counts.set(day, (counts.get(day) || 0) + 1)
    }
  }

  const months = monthsBetween(period.from, period.to).map((month) => {
    const days = daysInMonth(month)
    const [year, monthIndex] = month.split("-").map(Number)
    let total = 0
    for (let day = 1; day <= days; day += 1) {
      const iso = `${year}-${String(monthIndex).padStart(2, "0")}-${String(day).padStart(2, "0")}`
      const count = counts.get(iso) || 0
      total += spots > 0 ? Math.min(100, (count / spots) * 100) : 0
    }
    return {
      month,
      label: occupancyMonthLabel(month),
      percent: roundPercent(total / days),
      days,
    }
  })

  return { from: period.from, to: period.to, capacity: spots, months }
}
