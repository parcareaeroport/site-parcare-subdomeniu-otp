"use client"

import { useEffect, useState } from "react"
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { FileDown } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useAuth } from "@/context/auth-context"
import { adminAuthorizedFetch } from "@/lib/admin-authorized-fetch"
import { downloadOccupancyPdf } from "@/lib/occupancy-history-pdf"
import { parseOccupancyPeriod, type OccupancyHistory } from "@/lib/occupancy-history"

const currentYear = new Date().getFullYear()
const defaultFrom = `${currentYear}-01`
const defaultTo = `${currentYear}-12`

function formatPercent(value: number) {
  return `${value.toLocaleString("ro-RO", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`
}

export function OccupancyHistoryChart({ reloadKey = 0 }: { reloadKey?: number }) {
  const { user, loading: authLoading } = useAuth()
  const [from, setFrom] = useState(defaultFrom)
  const [to, setTo] = useState(defaultTo)
  const [applied, setApplied] = useState({ from: defaultFrom, to: defaultTo })
  const [report, setReport] = useState<OccupancyHistory | null>(null)
  const [loading, setLoading] = useState(true)
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (authLoading) return
    if (!user) {
      setLoading(false)
      setError("Trebuie să fii autentificat pentru a vedea gradul de ocupare.")
      return
    }
    const controller = new AbortController()
    const load = async () => {
      try {
        setLoading(true)
        setError(null)
        const response = await adminAuthorizedFetch(
          `/api/admin/occupancy-history?from=${applied.from}&to=${applied.to}`,
          user,
          { cache: "no-store", signal: controller.signal },
        )
        const body = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(body.error || "Gradul de ocupare nu a putut fi calculat.")
        setReport(body as OccupancyHistory)
      } catch (loadError) {
        if (controller.signal.aborted) return
        setReport(null)
        setError(loadError instanceof Error ? loadError.message : "Gradul de ocupare nu a putut fi calculat.")
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    void load()
    return () => controller.abort()
  }, [applied.from, applied.to, authLoading, reloadKey, user])

  const applyPeriod = () => {
    const period = parseOccupancyPeriod(from, to)
    if (!period.ok) {
      setError(period.error)
      return
    }
    setApplied({ from: period.from, to: period.to })
  }

  const exportPdf = async () => {
    if (!report) return
    try {
      setExporting(true)
      setError(null)
      await downloadOccupancyPdf(report)
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : "PDF-ul nu a putut fi generat.")
    } finally {
      setExporting(false)
    }
  }

  const angledLabels = (report?.months.length || 0) > 8

  return (
    <Card>
      <CardHeader className="gap-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
          <div>
            <CardTitle>Grad de ocupare</CardTitle>
            <CardDescription>
              Media zilnică a locurilor rezervate, raportată la limita actuală de locuri. Lunile viitoare arată doar rezervările deja făcute.
            </CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={exportPdf} disabled={!report || loading || exporting}>
            <FileDown className="mr-2 h-4 w-4" />
            {exporting ? "Se exportă..." : "Export PDF"}
          </Button>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="space-y-1 sm:w-44">
            <Label htmlFor="occupancy-from">De la</Label>
            <Input id="occupancy-from" type="month" value={from} onChange={(event) => setFrom(event.target.value)} />
          </div>
          <div className="space-y-1 sm:w-44">
            <Label htmlFor="occupancy-to">Până la</Label>
            <Input id="occupancy-to" type="month" value={to} onChange={(event) => setTo(event.target.value)} />
          </div>
          <Button type="button" onClick={applyPeriod} disabled={loading}>
            Aplică
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && <p className="text-sm text-red-600">{error}</p>}
        {loading ? (
          <div className="h-[300px] animate-pulse rounded bg-gray-100" />
        ) : report ? (
          <>
            <p className="text-sm text-muted-foreground">Limita de locuri: {report.capacity}</p>
            <div className="h-[320px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={report.months} margin={{ top: 8, right: 8, left: 0, bottom: angledLabels ? 24 : 0 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis
                    dataKey="label"
                    interval={0}
                    angle={angledLabels ? -40 : 0}
                    textAnchor={angledLabels ? "end" : "middle"}
                    height={angledLabels ? 70 : 30}
                    tick={{ fontSize: 12 }}
                  />
                  <YAxis domain={[0, 100]} tickFormatter={(value) => `${value}%`} width={48} />
                  <Tooltip formatter={(value) => [formatPercent(Number(value)), "Ocupare"]} />
                  <Bar dataKey="percent" fill="#22c55e" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-muted-foreground">
                    <th className="py-2 pr-4">Lună</th>
                    <th className="py-2 pr-4">Zile</th>
                    <th className="py-2 pr-4">Ocupare</th>
                  </tr>
                </thead>
                <tbody>
                  {report.months.map((month) => (
                    <tr key={month.month} className="border-t">
                      <td className="py-2 pr-4">{month.label}</td>
                      <td className="py-2 pr-4">{month.days}</td>
                      <td className="py-2 pr-4">{formatPercent(month.percent)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : null}
      </CardContent>
    </Card>
  )
}
