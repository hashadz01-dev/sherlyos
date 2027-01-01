export type PodGeoTag = {
  latitude: number
  longitude: number
  accuracyM: number | null
  capturedAt: string
}

export type PodPlaceLabel = {
  title: string
  detail: string | null
}

/** Best-effort reverse geocode in English; never blocks POD if the lookup fails. */
export async function lookupPodPlaceLabel(
  latitude: number,
  longitude: number,
): Promise<PodPlaceLabel | null> {
  try {
    const url = new URL("https://nominatim.openstreetmap.org/reverse")
    url.searchParams.set("format", "jsonv2")
    url.searchParams.set("lat", String(latitude))
    url.searchParams.set("lon", String(longitude))
    url.searchParams.set("zoom", "18")
    // Prefer English place names (local scripts such as Malayalam otherwise).
    url.searchParams.set("accept-language", "en")
    const response = await fetch(url, {
      headers: {
        Accept: "application/json",
        "Accept-Language": "en",
      },
      signal: AbortSignal.timeout(4_000),
    })
    if (!response.ok) return null
    const data = (await response.json()) as {
      name?: string
      display_name?: string
      address?: {
        suburb?: string
        village?: string
        town?: string
        city?: string
        state?: string
        country?: string
      }
    }
    const locality =
      data.address?.suburb ||
      data.address?.village ||
      data.address?.town ||
      data.address?.city ||
      data.name
    const region = [locality, data.address?.state, data.address?.country]
      .filter(Boolean)
      .join(", ")
    return {
      title: region || "Delivery location",
      detail: data.display_name ?? null,
    }
  } catch {
    return null
  }
}

/** Readable geo-tag for the photo viewer. The same lines are burned into the JPEG. */
export function geoStampNote(
  geo: PodGeoTag,
  place: PodPlaceLabel | null,
  placeFallback: string,
) {
  const placeLine = place?.title || placeFallback
  const detail = place?.detail?.trim()
  const accuracy = geo.accuracyM != null ? `, accuracy ±${Math.round(geo.accuracyM)} m` : ""
  const lines = [
    placeLine,
    detail || null,
    `Lat ${geo.latitude.toFixed(6)}, Long ${geo.longitude.toFixed(6)}${accuracy}`,
    formatStampClock(geo.capturedAt),
  ].filter(Boolean)
  return lines.join("\n").slice(0, 500)
}

function formatStampClock(iso: string) {
  const date = new Date(iso)
  const datePart = date.toLocaleDateString(undefined, {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
  })
  const timePart = date.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  })
  const offsetMin = -date.getTimezoneOffset()
  const sign = offsetMin >= 0 ? "+" : "-"
  const abs = Math.abs(offsetMin)
  const hh = String(Math.floor(abs / 60)).padStart(2, "0")
  const mm = String(abs % 60).padStart(2, "0")
  return `${datePart} ${timePart} GMT ${sign}${hh}:${mm}`
}

export type GeoStampBranding = {
  /** Top banner label burned into the JPEG. */
  heading?: string
  /** Fallback place line when reverse geocode is empty. */
  placeFallback?: string
}

export type GeoStampPlan = {
  pad: number
  titleSize: number
  bodySize: number
  smallSize: number
  bandHeight: number
  /** Baselines measured from the top of the stamp band. */
  headingY: number
  placeY: number
  detailYs: number[]
  coordsY: number
  clockY: number
}

/**
 * Size the stamp from the lines it must show. Font size follows the frame width,
 * so a fixed share of the height used to push the address, coordinates, and time
 * off the bottom of a wide camera frame.
 */
export function planGeoStamp(
  width: number,
  height: number,
  detailLines: number,
): GeoStampPlan {
  const pad = Math.max(8, Math.round(width * 0.025))
  let titleSize = Math.max(14, Math.round(width * 0.028))
  let bodySize = Math.max(12, Math.round(width * 0.022))
  let smallSize = Math.max(11, Math.round(width * 0.018))
  const lines = Math.max(0, Math.min(2, detailLines))

  const bandFor = () => {
    const gaps =
      Math.round(bodySize * 0.45) +
      (lines > 0 ? lines * Math.round(smallSize * 0.35) : 0) +
      Math.round(smallSize * 0.55) +
      Math.round(smallSize * 0.4)
    return pad * 2 + titleSize + bodySize + lines * smallSize + bodySize + smallSize + gaps
  }

  // Keep the banner readable, but never taller than the frame.
  const maxBand = Math.max(72, Math.min(height - 4, Math.round(height * 0.46)))
  while (bandFor() > maxBand && titleSize > 11) {
    titleSize -= 1
    bodySize = Math.max(10, bodySize - 1)
    smallSize = Math.max(9, smallSize - 1)
  }

  const bandHeight = Math.min(height, bandFor())
  let y = pad + titleSize
  const headingY = y
  y += Math.round(bodySize * 0.45) + bodySize
  const placeY = y
  const detailYs: number[] = []
  for (let index = 0; index < lines; index += 1) {
    y += Math.round(smallSize * 0.35) + smallSize
    detailYs.push(y)
  }
  y += Math.round(smallSize * 0.55) + bodySize
  const coordsY = y
  y += Math.round(smallSize * 0.4) + smallSize
  const clockY = y

  return {
    pad,
    titleSize,
    bodySize,
    smallSize,
    bandHeight,
    headingY,
    placeY,
    detailYs,
    coordsY,
    clockY,
  }
}

/** Break a long address across the stamp instead of cutting it to one short line. */
function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
) {
  const words = text.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  const lines: string[] = []
  let current = ""
  for (const word of words) {
    const next = current ? `${current} ${word}` : word
    if (current && ctx.measureText(next).width > maxWidth) {
      lines.push(current)
      current = word
      if (lines.length === maxLines) break
    } else {
      current = next
    }
  }
  if (lines.length < maxLines && current) lines.push(current)
  const used = lines.join(" ")
  if (used.length < text.trim().length && lines.length > 0) {
    lines[lines.length - 1] = truncateCanvasText(ctx, `${lines[lines.length - 1]}…`, maxWidth)
  }
  return lines.map((line) => truncateCanvasText(ctx, line, maxWidth))
}

/**
 * Burn a GPS Map Camera–style banner onto the bottom of the frame.
 * Mutates the canvas in place so the uploaded JPEG carries the stamp.
 */
export function drawPodGeoStamp(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  geo: PodGeoTag,
  place: PodPlaceLabel | null,
  branding: GeoStampBranding = {},
) {
  const heading = branding.heading ?? "SherlysOS POD"
  const placeFallback = branding.placeFallback ?? "Store delivery location"
  const detail = place?.detail?.trim() || null
  // Plan for two address lines, then drop the second if the address fits on one.
  const planned = planGeoStamp(width, height, detail ? 2 : 0)
  ctx.font = `400 ${planned.smallSize}px system-ui, sans-serif`
  const detailLines = detail
    ? wrapCanvasText(ctx, detail, width - planned.pad * 2, 2)
    : []
  const plan = detailLines.length === planned.detailYs.length
    ? planned
    : planGeoStamp(width, height, detailLines.length)
  const top = height - plan.bandHeight

  ctx.save()
  ctx.fillStyle = "rgba(0, 0, 0, 0.72)"
  ctx.fillRect(0, top, width, plan.bandHeight)

  ctx.fillStyle = "#ffffff"
  ctx.font = `700 ${plan.titleSize}px system-ui, sans-serif`
  ctx.fillText(heading, plan.pad, top + plan.headingY)

  ctx.font = `600 ${plan.bodySize}px system-ui, sans-serif`
  const title = place?.title || placeFallback
  ctx.fillText(truncateCanvasText(ctx, title, width - plan.pad * 2), plan.pad, top + plan.placeY)

  if (detailLines.length > 0) {
    ctx.font = `400 ${plan.smallSize}px system-ui, sans-serif`
    ctx.fillStyle = "#e2e8f0"
    detailLines.forEach((line, index) => {
      const baseline = plan.detailYs[index]
      if (baseline != null) ctx.fillText(line, plan.pad, top + baseline)
    })
  }

  ctx.fillStyle = "#ffffff"
  ctx.font = `600 ${plan.bodySize}px system-ui, sans-serif`
  const accuracy =
    geo.accuracyM != null ? `  ·  ±${Math.round(geo.accuracyM)}m` : ""
  ctx.fillText(
    truncateCanvasText(
      ctx,
      `Lat ${geo.latitude.toFixed(6)}°    Long ${geo.longitude.toFixed(6)}°${accuracy}`,
      width - plan.pad * 2,
    ),
    plan.pad,
    top + plan.coordsY,
  )

  ctx.font = `500 ${plan.smallSize}px system-ui, sans-serif`
  ctx.fillStyle = "#cbd5e1"
  ctx.fillText(formatStampClock(geo.capturedAt), plan.pad, top + plan.clockY)
  ctx.restore()
}

function truncateCanvasText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number) {
  if (ctx.measureText(text).width <= maxWidth) return text
  let truncated = text
  while (truncated.length > 4 && ctx.measureText(`${truncated}…`).width > maxWidth) {
    truncated = truncated.slice(0, -1)
  }
  return `${truncated}…`
}

export function canvasToJpegFile(canvas: HTMLCanvasElement, name: string) {
  return new Promise<File>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error("Could not encode the store photo."))
          return
        }
        resolve(new File([blob], name, { type: "image/jpeg" }))
      },
      "image/jpeg",
      0.88,
    )
  })
}

function geoTagFromPosition(position: GeolocationPosition): PodGeoTag {
  return {
    latitude: Number(position.coords.latitude.toFixed(6)),
    longitude: Number(position.coords.longitude.toFixed(6)),
    accuracyM:
      typeof position.coords.accuracy === "number"
        ? Number(position.coords.accuracy.toFixed(2))
        : null,
    // Stamp clock uses this ISO so date and time are burned into the JPEG.
    capturedAt: new Date().toISOString(),
  }
}

function rejectGeoError(error: GeolocationPositionError): Error {
  if (error.code === error.PERMISSION_DENIED) {
    return new Error("Allow location access to geo-tag the photo.")
  }
  if (error.code === error.TIMEOUT) {
    return new Error("Location timed out. Try again outdoors or turn on device location.")
  }
  return new Error("Location unavailable. Turn on device location and retry.")
}

/**
 * Resolve geolocation for the photo stamp.
 * Tries a short high-accuracy fix first, then a cached/low-accuracy fallback —
 * mobile browsers often hang forever on enableHighAccuracy indoors.
 */
export function readPodGeoTag(): Promise<PodGeoTag> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("This device cannot provide a geo tag."))
      return
    }

    const onSuccess = (position: GeolocationPosition) => {
      resolve(geoTagFromPosition(position))
    }

    navigator.geolocation.getCurrentPosition(
      onSuccess,
      (error) => {
        // Permission denial is final — do not retry and re-prompt.
        if (error.code === error.PERMISSION_DENIED) {
          reject(rejectGeoError(error))
          return
        }
        navigator.geolocation.getCurrentPosition(
          onSuccess,
          (fallbackError) => reject(rejectGeoError(fallbackError)),
          {
            enableHighAccuracy: false,
            timeout: 12_000,
            maximumAge: 60_000,
          },
        )
      },
      {
        enableHighAccuracy: true,
        timeout: 8_000,
        maximumAge: 30_000,
      },
    )
  })
}
