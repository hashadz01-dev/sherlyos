import { describe, expect, it } from "vitest"
import {
  productPhotoObjectPath,
  productPhotoProblem,
} from "@/lib/products/photo"

function file(name: string, type: string, size: number) {
  return new File([new Uint8Array(size)], name, { type })
}

describe("product pack photo", () => {
  it("accepts a JPEG under the size limit", () => {
    expect(productPhotoProblem(file("pack.jpg", "image/jpeg", 1024))).toBeNull()
  })

  it("rejects a non-image file and an oversized photo", () => {
    expect(productPhotoProblem(file("pack.pdf", "application/pdf", 1024))).toBe(
      "Use a JPEG, PNG, or WebP image.",
    )
    const oversized = file("pack.jpg", "image/jpeg", 8)
    Object.defineProperty(oversized, "size", { value: 5 * 1024 * 1024 + 1 })
    expect(productPhotoProblem(oversized)).toBe("Image must be 5 MB or smaller.")
  })

  it("reads the storage path from a public product-photos URL", () => {
    expect(
      productPhotoObjectPath(
        "https://example.supabase.co/storage/v1/object/public/product-photos/ba96d333-ebdc-4445-87bb-65915d8f5ebb/abc.jpg",
      ),
    ).toBe("ba96d333-ebdc-4445-87bb-65915d8f5ebb/abc.jpg")
    expect(productPhotoObjectPath("/products/avt/coffee-powder.jpg")).toBeNull()
  })
})
