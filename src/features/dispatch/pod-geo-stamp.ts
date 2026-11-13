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
  const bandHeight = Math.max(Math.round(height * 0.26), 120)
  const top = height - bandHeight
  const pad = Math.round(width * 0.03)
  const titleSize = Math.max(14, Math.round(width * 0.035))
  const bodySize = Math.max(12, Math.round(width * 0.028))
  const smallSize = Math.max(11, Math.round(width * 0.024))

  ctx.save()
  ctx.fillStyle = "rgba(0, 0, 0, 0.72)"
  ctx.fillRect(0, top, width, bandHeight)

  let y = top + pad + titleSize
  ctx.fillStyle = "#ffffff"
  ctx.font = `700 ${titleSize}px system-ui, sans-serif`
  ctx.fillText(heading, pad, y)

  y += titleSize + Math.round(bodySize * 0.55)
  ctx.font = `600 ${bodySize}px system-ui, sans-serif`
  const title = place?.title || placeFallback
  ctx.fillText(truncateCanvasText(ctx, title, width - pad * 2), pad, y)

  if (place?.detail) {
    y += bodySize + Math.round(smallSize * 0.45)
    ctx.font = `400 ${smallSize}px system-ui, sans-serif`
    ctx.fillStyle = "#e2e8f0"
    ctx.fillText(truncateCanvasText(ctx, place.detail, width - pad * 2), pad, y)
  }

  y += bodySize + Math.round(smallSize * 0.7)
  ctx.fillStyle = "#ffffff"
  ctx.font = `600 ${bodySize}px system-ui, sans-serif`
  const accuracy =
    geo.accuracyM != null ? `  ·  ±${Math.round(geo.accuracyM)}m` : ""
  ctx.fillText(
    `Lat ${geo.latitude.toFixed(6)}°    Long ${geo.longitude.toFixed(6)}°${accuracy}`,
    pad,
    y,
  )

  y += bodySize + Math.round(smallSize * 0.55)
  ctx.font = `500 ${smallSize}px system-ui, sans-serif`
  ctx.fillStyle = "#cbd5e1"
  ctx.fillText(formatStampClock(geo.capturedAt), pad, y)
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
