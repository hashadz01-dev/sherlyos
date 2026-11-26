/**
 * Desktop-safe microphone acquisition for voice notes.
 * Phones usually expose one mic; Windows PCs often rely on a Bluetooth/TWS
 * headset whose Hands-Free profile only appears after a careful getUserMedia
 * path (and fails with errors that are not always "permission denied").
 */

export type OpenMicrophoneResult = {
  stream: MediaStream
  /** Human label when the browser exposes one (often empty before grant). */
  label: string | null
}

/** Prefer common headset-friendly processing; fall back when a device rejects it. */
const IDEAL_AUDIO: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
}

function isDomException(error: unknown): error is DOMException {
  return (
    typeof DOMException !== "undefined" && error instanceof DOMException
  )
}

/**
 * Map getUserMedia failures to operator-facing copy.
 * Permission is only one of several desktop failure modes (missing BT mic, busy device).
 */
export function mapMicrophoneError(error: unknown): string {
  if (!isDomException(error) && !(error instanceof Error)) {
    return "Could not open the microphone. Check that your headset is connected and try again."
  }

  const name = isDomException(error) ? error.name : ""
  const message = error.message.toLowerCase()

  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return (
      "Microphone access is blocked. Click the lock or site-info icon next to the address bar, " +
      "allow Microphone, then press Record again."
    )
  }

  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return (
      "No microphone was found. On this PC, set your TWS/headset as the default recording device " +
      "(Windows Sound settings -> Input), keep Hands-Free / Headset mode connected, then try again."
    )
  }

  if (name === "NotReadableError" || name === "TrackStartError") {
    return (
      "The microphone is busy or unavailable. Close other apps using the headset mic " +
      "(Teams, Zoom, Discord), then try again."
    )
  }

  if (name === "OverconstrainedError" || name === "ConstraintNotSatisfiedError") {
    return "This microphone rejected the recording settings. Try again, or pick another input device."
  }

  if (name === "AbortError" || message.includes("abort")) {
    return "Microphone open was interrupted (common when a Bluetooth headset switches mode). Try Record again."
  }

  if (name === "SecurityError" || !window.isSecureContext) {
    return "Microphone recording needs a secure page (https or localhost)."
  }

  return "Could not open the microphone. Check that your headset is connected and try again."
}

async function tryGetUserMedia(
  constraints: MediaStreamConstraints,
): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia(constraints)
}

/** List audio inputs; labels may be blank until permission has been granted once. */
async function listAudioInputs(): Promise<MediaDeviceInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return []
  const devices = await navigator.mediaDevices.enumerateDevices()
  return devices.filter((device) => device.kind === "audioinput" && device.deviceId)
}

/**
 * Open any usable mic: default -> ideal processing -> each enumerated deviceId.
 * Explicit deviceId retries help when Windows exposes the TWS Hands-Free mic
 * but the default input is missing or disabled.
 */
export async function openMicrophoneStream(): Promise<OpenMicrophoneResult> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new DOMException(
      "This browser cannot open a microphone.",
      "NotSupportedError",
    )
  }

  const attempts: MediaStreamConstraints[] = [
    { audio: true },
    { audio: IDEAL_AUDIO },
  ]

  let lastError: unknown = null

  for (const constraints of attempts) {
    try {
      const stream = await tryGetUserMedia(constraints)
      return {
        stream,
        label: stream.getAudioTracks()[0]?.label || null,
      }
    } catch (error) {
      lastError = error
      // Permission hard-block: further deviceId retries will not help.
      if (isDomException(error) && (error.name === "NotAllowedError" || error.name === "PermissionDeniedError")) {
        throw error
      }
    }
  }

  // After a failed default open, walk every known audioinput (TWS Hands-Free, USB, etc.).
  const inputs = await listAudioInputs()
  for (const input of inputs) {
    try {
      const stream = await tryGetUserMedia({
        audio: {
          ...IDEAL_AUDIO,
          deviceId: { exact: input.deviceId },
        },
      })
      return {
        stream,
        label: stream.getAudioTracks()[0]?.label || input.label || null,
      }
    } catch (error) {
      lastError = error
      try {
        // Some Bluetooth profiles reject echoCancellation constraints.
        const stream = await tryGetUserMedia({
          audio: { deviceId: { exact: input.deviceId } },
        })
        return {
          stream,
          label: stream.getAudioTracks()[0]?.label || input.label || null,
        }
      } catch (retryError) {
        lastError = retryError
      }
    }
  }

  if (lastError) throw lastError
  throw new DOMException("No microphone was found.", "NotFoundError")
}