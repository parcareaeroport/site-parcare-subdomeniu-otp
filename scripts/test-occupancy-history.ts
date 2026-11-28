import assert from "node:assert/strict"
import { test } from "node:test"
import { calculateMonthlyOccupancy } from "../lib/occupancy-history.ts"

test("a two-day stay is 1/10 on those days and averages across the whole month", () => {
  const result = calculateMonthlyOccupancy(
    [{ startDate: "2026-06-01", endDate: "2026-06-02", status: "confirmed_paid" }],
    10,
    "2026-06",
    "2026-06",
  )
  assert.equal(result.months.length, 1)
  assert.equal(result.months[0].days, 30)
  // Two days at 10%, twenty-eight days at 0%: 20 / 30 = 0.666... → 0.7
  assert.equal(result.months[0].percent, 0.7)
})

test("cancelled and unmatched stays do not occupy a day", () => {
  const result = calculateMonthlyOccupancy(
    [
      { startDate: "2026-06-01", endDate: "2026-06-30", status: "cancelled_by_admin" },
      { startDate: "2026-06-01", endDate: "2026-06-30", status: "unmatched_lpr" },
      { startDate: "2026-06-01", endDate: "2026-06-01", status: "api_error" },
    ],
    10,
    "2026-06",
    "2026-06",
  )
  assert.equal(result.months[0].percent, 0)
})

test("a stay that crosses midnight into the next month counts in both months", () => {
  const result = calculateMonthlyOccupancy(
    [{ startDate: "2026-06-30", endDate: "2026-07-01", status: "expired" }],
    10,
    "2026-06",
    "2026-07",
  )
  assert.equal(result.months[0].percent, 0.3)
  assert.equal(result.months[1].days, 31)
  assert.equal(result.months[1].percent, 0.3)
})
