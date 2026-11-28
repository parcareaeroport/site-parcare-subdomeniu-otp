"use client"

import type { OccupancyHistory } from "@/lib/occupancy-history"
import { occupancyMonthLabel } from "@/lib/occupancy-history"

const FONT_URL = "/fonts/Roboto-Regular.ttf"
const GREEN: [number, number, number] = [34, 197, 94]

function formatPercent(value: number) {
  return `${value.toLocaleString("ro-RO", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`
}

function arrayBufferToBase64(buffer: ArrayBuffer) {
  let binary = ""
  const bytes = new Uint8Array(buffer)
  const chunk = 0x8000
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
  }
  return btoa(binary)
}

export async function downloadOccupancyPdf(report: OccupancyHistory) {
  const fontResponse = await fetch(FONT_URL)
  if (!fontResponse.ok) throw new Error("Fontul pentru PDF nu a putut fi încărcat.")
  const { jsPDF } = await import("jspdf")
  const wide = report.months.length > 14
  const doc = new jsPDF({ orientation: wide ? "landscape" : "portrait", unit: "mm", format: "a4" })
  const font = arrayBufferToBase64(await fontResponse.arrayBuffer())
  doc.addFileToVFS("Roboto-Regular.ttf", font)
  doc.addFont("Roboto-Regular.ttf", "Roboto", "normal")
  doc.setFont("Roboto")

  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()
  const margin = 14
  const contentWidth = pageWidth - margin * 2
  let y = 16

  doc.setFontSize(18)
  doc.text("Grad de ocupare", margin, y)
  y += 7
  doc.setFontSize(11)
  doc.setTextColor(80)
  doc.text("OTP Parking", margin, y)
  y += 6
  doc.setTextColor(20)
  doc.text(`Perioada: ${occupancyMonthLabel(report.from)} – ${occupancyMonthLabel(report.to)}`, margin, y)
  y += 5
  doc.text(`Limita de locuri: ${report.capacity}`, margin, y)
  y += 6
  doc.setFontSize(10)
  const note = doc.splitTextToSize(
    "Procentul este media zilnică a locurilor rezervate. Lunile viitoare includ doar rezervările deja făcute.",
    contentWidth,
  )
  const noteLines = Array.isArray(note) ? note : [note]
  doc.text(noteLines, margin, y)
  y += noteLines.length * 5 + 4

  const chartHeight = 48
  const chartBottom = y + chartHeight
  doc.setDrawColor(220)
  doc.setLineWidth(0.2)
  doc.line(margin, chartBottom, margin + contentWidth, chartBottom)
  doc.setFontSize(8)
  doc.setTextColor(120)
  doc.text("100%", margin, y + 3)
  doc.text("0%", margin, chartBottom - 1)
  const labelWidth = 12
  const plotLeft = margin + labelWidth
  const plotWidth = contentWidth - labelWidth
  const count = report.months.length
  const gap = count > 18 ? 0.6 : 1.2
  const barWidth = Math.max(1.2, (plotWidth - gap * (count - 1)) / count)
  doc.setFillColor(...GREEN)
  report.months.forEach((month, index) => {
    const height = (month.percent / 100) * (chartHeight - 4)
    const x = plotLeft + index * (barWidth + gap)
    if (height > 0) doc.rect(x, chartBottom - height, barWidth, height, "F")
  })
  y = chartBottom + 8

  const columns = [contentWidth * 0.5, contentWidth * 0.2, contentWidth * 0.3]
  const rowHeight = 7
  const drawHeader = () => {
    doc.setFillColor(243, 244, 246)
    doc.rect(margin, y, contentWidth, rowHeight, "F")
    doc.setFontSize(10)
    doc.setTextColor(40)
    doc.text("Lună", margin + 2, y + 4.8)
    doc.text("Zile", margin + columns[0] + 2, y + 4.8)
    doc.text("Ocupare", margin + columns[0] + columns[1] + 2, y + 4.8)
    y += rowHeight
  }
  drawHeader()
  doc.setTextColor(20)
  for (const month of report.months) {
    if (y + rowHeight > pageHeight - margin) {
      doc.addPage()
      y = margin
      drawHeader()
      doc.setTextColor(20)
    }
    doc.setDrawColor(230)
    doc.line(margin, y + rowHeight, margin + contentWidth, y + rowHeight)
    doc.text(month.label, margin + 2, y + 4.8)
    doc.text(String(month.days), margin + columns[0] + 2, y + 4.8)
    doc.text(formatPercent(month.percent), margin + columns[0] + columns[1] + 2, y + 4.8)
    y += rowHeight
  }

  doc.save(`grad-ocupare-${report.from}-${report.to}.pdf`)
}
