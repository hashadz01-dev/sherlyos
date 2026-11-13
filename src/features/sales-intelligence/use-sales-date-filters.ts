import { useState } from "react"
import { utcDayEndExclusive, utcDayStart } from "@/lib/reports/format"

/** Shared UTC date window for Sales Intelligence list/export filters. */
export function useSalesDateFilters() {
  const [fromDate, setFromDate] = useState("")
  const [toDate, setToDate] = useState("")

  return {
    fromDate,
    toDate,
    setFromDate,
    setToDate,
    posted_from: utcDayStart(fromDate),
    posted_to: utcDayEndExclusive(toDate),
  }
}
