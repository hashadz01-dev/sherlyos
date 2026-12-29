import { callRpc } from "@/lib/masters/api"
import { toUserRpcMessage } from "@/lib/rpc/user-error"
import { getSupabaseBrowserClient } from "@/lib/supabase/client"

/** Public bucket for catalogue pack photos. Cards render the stored public URL. */
export const PRODUCT_PHOTO_BUCKET = "product-photos"

export const PRODUCT_PHOTO_ACCEPT = "image/jpeg,image/png,image/webp"

const PRODUCT_PHOTO_MAX_BYTES = 5 * 1024 * 1024
const PRODUCT_PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const

function client() {
  const supabase = getSupabaseBrowserClient()
  if (!supabase) {
    throw new Error("Supabase is not configured.")
  }
  return supabase
}

function photoExtension(file: File): string {
  if (file.type === "image/png") return "png"
  if (file.type === "image/webp") return "webp"
  return "jpg"
}

/** Operator-facing reason a chosen file cannot be stored as a pack photo. */
export function productPhotoProblem(file: File): string | null {
  if (!PRODUCT_PHOTO_TYPES.includes(file.type as (typeof PRODUCT_PHOTO_TYPES)[number])) {
    return "Use a JPEG, PNG, or WebP image."
  }
  if (file.size > PRODUCT_PHOTO_MAX_BYTES) {
    return "Image must be 5 MB or smaller."
  }
  return null
}

/**
 * Object path inside product-photos, or null when the URL is a seeded
 * /products/... catalogue file that this app should not delete.
 */
export function productPhotoObjectPath(imageUrl: string | null | undefined): string | null {
  if (!imageUrl) return null
  const marker = `/object/public/${PRODUCT_PHOTO_BUCKET}/`
  const index = imageUrl.indexOf(marker)
  if (index === -1) return null
  const path = decodeURIComponent(imageUrl.slice(index + marker.length).split("?")[0] ?? "")
  return path || null
}

async function removeStoredPhoto(imageUrl: string | null | undefined) {
  const objectPath = productPhotoObjectPath(imageUrl)
  if (!objectPath) return
  await client().storage.from(PRODUCT_PHOTO_BUCKET).remove([objectPath])
}

/**
 * Upload a pack photo, then persist its public URL on the product row.
 * The product id is required so the object stays in that product's folder.
 */
export async function uploadProductPhoto(
  productId: string,
  file: File,
  previousUrl?: string | null,
): Promise<string> {
  const problem = productPhotoProblem(file)
  if (problem) throw new Error(problem)

  const supabase = client()
  const objectPath = `${productId}/${crypto.randomUUID()}.${photoExtension(file)}`
  const uploaded = await supabase.storage
    .from(PRODUCT_PHOTO_BUCKET)
    .upload(objectPath, file, { contentType: file.type, upsert: false })
  if (uploaded.error) {
    throw new Error(toUserRpcMessage(uploaded.error))
  }

  const publicUrl = supabase.storage.from(PRODUCT_PHOTO_BUCKET).getPublicUrl(objectPath).data
    .publicUrl
  try {
    await callRpc("set_product_image_url", {
      p_product_id: productId,
      p_image_url: publicUrl,
    })
  } catch (error) {
    await supabase.storage.from(PRODUCT_PHOTO_BUCKET).remove([objectPath])
    throw error
  }

  if (previousUrl && previousUrl !== publicUrl) {
    void removeStoredPhoto(previousUrl)
  }

  return publicUrl
}

/** Clear the stored pack photo and remove a previously uploaded object. */
export async function clearProductPhoto(
  productId: string,
  previousUrl?: string | null,
): Promise<void> {
  await callRpc("set_product_image_url", {
    p_product_id: productId,
    p_image_url: null,
  })
  void removeStoredPhoto(previousUrl)
}
