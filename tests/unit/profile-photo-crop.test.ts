import { describe, expect, it } from "vitest"
import {
  PROFILE_CROP_PAN_SCALE,
  centeredPhotoOffset,
  clampPhotoOffset,
  coverScale,
  drawnSize,
} from "@/lib/employees/photo-crop"

describe("profile photo crop", () => {
  it("covers the circle and starts centered", () => {
    expect(coverScale(400, 200, 280)).toBe(1.4)
    const drawn = drawnSize({
      naturalWidth: 400,
      naturalHeight: 200,
      view: 280,
      zoom: 1,
    })
    expect(drawn.width).toBe(560 * PROFILE_CROP_PAN_SCALE)
    expect(drawn.height).toBe(280 * PROFILE_CROP_PAN_SCALE)
    expect(centeredPhotoOffset(400, 200, 280, 1)).toEqual({
      offsetX: (280 - drawn.width) / 2,
      offsetY: (280 - drawn.height) / 2,
    })
  })

  it("leaves room to drag a portrait photo sideways", () => {
    // A tall photo used to match the circle width exactly, so left and right could not move.
    const drawn = drawnSize({
      naturalWidth: 300,
      naturalHeight: 400,
      view: 280,
      zoom: 1,
    })
    expect(drawn.width).toBeGreaterThan(280)
    expect(drawn.height).toBeGreaterThan(280)
    const centered = centeredPhotoOffset(300, 400, 280, 1)
    expect(
      clampPhotoOffset(centered.offsetX + 24, centered.offsetY, drawn.width, drawn.height, 280),
    ).toEqual({
      offsetX: centered.offsetX + 24,
      offsetY: centered.offsetY,
    })
  })

  it("keeps the dragged image covering the circle", () => {
    expect(clampPhotoOffset(40, -400, 560, 280, 280)).toEqual({
      offsetX: 0,
      offsetY: 0,
    })
    expect(clampPhotoOffset(-500, 10, 560, 280, 280)).toEqual({
      offsetX: -280,
      offsetY: 0,
    })
  })
})
