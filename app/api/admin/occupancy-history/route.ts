import { NextResponse } from "next/server"
import { adminDb } from "@/lib/firebase-admin"
import { authorizeAdminRequest } from "@/lib/admin-api-auth"
import { calculateMonthlyOccupancy, parseOccupancyPeriod, type OccupancyHistoryBooking } from "@/lib/occupancy-history"

export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const authResult = await authorizeAdminRequest(request, ["admin", "employee"])
  if (!authResult.ok) return authResult.response

  const url = new URL(request.url)
  const period = parseOccupancyPeriod(url.searchParams.get("from") || "", url.searchParams.get("to") || "")
  if (!period.ok) return NextResponse.json({ error: period.error }, { status: 400 })

  try {
    const [settingsDoc, bookingsSnap] = await Promise.all([
      adminDb.collection("config").doc("reservationSettings").get(),
      adminDb.collection("bookings").select("startDate", "endDate", "status").get(),
    ])
    const capacity = Number(settingsDoc.data()?.maxTotalReservations || 0)
    const bookings: OccupancyHistoryBooking[] = bookingsSnap.docs.map((doc) => {
      const data = doc.data()
      return {
        startDate: typeof data.startDate === "string" ? data.startDate : null,
        endDate: typeof data.endDate === "string" ? data.endDate : null,
        status: typeof data.status === "string" ? data.status : null,
      }
    })
    const result = calculateMonthlyOccupancy(bookings, capacity, period.from, period.to)
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("[occupancy-history] Failed to calculate monthly occupancy.", error)
    return NextResponse.json({ error: "Gradul de ocupare nu a putut fi calculat." }, { status: 500 })
  }
}
