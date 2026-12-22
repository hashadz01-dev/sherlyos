/**
 * Profile photo framing. The circle starts with the image centered and covering
 * the frame; drag and zoom move the face, then the visible square is saved.
 */

export const PROFILE_CROP_VIEW = 280
export const PROFILE_CROP_OUTPUT = 512
/**
 * Tight cover fits one side of the photo exactly to the circle, which locks
 * drag on that axis. This extra scale leaves room to move left, right, up,
 * and down on portrait, landscape, and square pictures.
 */
export const PROFILE_CROP_PAN_SCALE = 1.25

export type PhotoCropFrame = {
  naturalWidth: number
  naturalHeight: number
  view: number
  zoom: number
  offsetX: number
  offsetY: number
}

/** Scale that makes the image cover the circular frame at zoom 1. */
export function coverScale(naturalWidth: number, naturalHeight: number, view: number): number {
  return Math.max(view / naturalWidth, view / naturalHeight)
}

export function drawnSize(frame: Pick<PhotoCropFrame, "naturalWidth" | "naturalHeight" | "view" | "zoom">) {
  const scale =
    coverScale(frame.naturalWidth, frame.naturalHeight, frame.view) * PROFILE_CROP_PAN_SCALE * frame.zoom
  return {
    scale,
    width: frame.naturalWidth * scale,
    height: frame.naturalHeight * scale,
  }
}

/** Keep the image covering the frame so empty corners never show inside the circle. */
export function clampPhotoOffset(
  offsetX: number,
  offsetY: number,
  drawnWidth: number,
  drawnHeight: number,
  view: number,
): { offsetX: number; offsetY: number } {
  const minX = Math.min(0, view - drawnWidth)
  const minY = Math.min(0, view - drawnHeight)
  return {
    offsetX: Math.min(0, Math.max(minX, offsetX)),
    offsetY: Math.min(0, Math.max(minY, offsetY)),
  }
}

/** Center the image in the frame at the current zoom. */
export function centeredPhotoOffset(
  naturalWidth: number,
  naturalHeight: number,
  view: number,
  zoom: number,
): { offsetX: number; offsetY: number } {
  const drawn = drawnSize({ naturalWidth, naturalHeight, view, zoom })
  return clampPhotoOffset(
    (view - drawn.width) / 2,
    (view - drawn.height) / 2,
    drawn.width,
    drawn.height,
    view,
  )
}

/**
 * Draw the framed circle's square onto a canvas and return a JPEG file.
 * @param image - Loaded source image
 * @param frame - Current drag and zoom
 */
export async function cropProfilePhoto(image: HTMLImageElement, frame: PhotoCropFrame): Promise<File> {
  const drawn = drawnSize(frame)
  const clamped = clampPhotoOffset(
    frame.offsetX,
    frame.offsetY,
    drawn.width,
    drawn.height,
    frame.view,
  )
  const sourceSize = frame.view / drawn.scale
  const sourceX = -clamped.offsetX / drawn.scale
  const sourceY = -clamped.offsetY / drawn.scale

  const canvas = document.createElement("canvas")
  canvas.width = PROFILE_CROP_OUTPUT
  canvas.height = PROFILE_CROP_OUTPUT
  const context = canvas.getContext("2d")
  if (!context) throw new Error("Photo could not be prepared.")
  context.drawImage(
    image,
    sourceX,
    sourceY,
    sourceSize,
    sourceSize,
    0,
    0,
    PROFILE_CROP_OUTPUT,
    PROFILE_CROP_OUTPUT,
  )

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (next) => {
        if (next) resolve(next)
        else reject(new Error("Photo could not be prepared."))
      },
      "image/jpeg",
      0.92,
    )
  })
  return new File([blob], "profile-photo.jpg", { type: "image/jpeg" })
}
