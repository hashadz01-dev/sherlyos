import { useEffect, useState, type ReactNode } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useForm } from "react-hook-form"
import { useUnsavedWorkGuard } from "@/hooks/use-unsaved-work-guard"
import { Package } from "lucide-react"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { AppModal } from "@/components/shared/AppModal"
import { TextField } from "@/components/forms/TextField"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import { callRpc, loadRows } from "@/lib/masters/api"
import { setProductBillingConversion, setProductHsnSac } from "@/lib/pricing/api"
import { getProduct, searchProducts } from "@/lib/masters/product-search"
import { caseWeightGrams, formatGrams } from "@/lib/products/weight"
import {
  PRODUCT_PHOTO_ACCEPT,
  clearProductPhoto,
  productPhotoProblem,
  uploadProductPhoto,
} from "@/lib/products/photo"
import { notify } from "@/lib/utilities/notify"
import { catalogQuery } from "@/lib/query/cache-policy"
import { invalidateProductCatalogs } from "@/lib/query/invalidate-catalogs"
import { optimisticPatchLists, rollbackPatchedLists } from "@/lib/query/optimistic"
import {
  emptyToNull,
  productSchema,
  type ProductValues,
} from "@/lib/validations/masters"
import {
  ConfirmStatusDialog,
  FilterSelect,
  SearchField,
} from "@/features/masters/MasterControls"
import {
  ProductCard,
  ProductCardGrid,
  ProductCardSkeletons,
  ProductLayoutToggle,
  productRelationLabel,
  readProductLayout,
  writeProductLayout,
  type ProductLayout,
} from "@/features/masters/products/ProductCards"
import { matchesStatus } from "@/lib/masters/filters"
import { formatPackAmount } from "@/lib/masters/pack-amount"

type Product = {
  id: string
  sku: string
  name: string
  category_id: string | null
  supplier_id: string | null
  is_active: boolean
  expiry_policy: "expiry_controlled" | "non_expiring" | null
  billing_unit?: string | null
  billed_units_per_case?: number | string | null
  piece_weight_grams?: number | string | null
  image_url?: string | null
  hsn_sac_code?: string | null
}

type Named = { id: string; name: string; is_active: boolean }

const emptyValues: ProductValues = {
  name: "",
  sku: "",
  categoryId: "",
  supplierId: "",
  hsnSacCode: "",
}

type ProductSavePayload = {
  values: ProductValues
  photoFile: File | null
  removePhoto: boolean
}

export function ProductsPage() {
  useDocumentTitle("Products")
  const { can } = useAccess()
  const queryClient = useQueryClient()
  const [search, setSearch] = useState("")
  const [categoryFilter, setCategoryFilter] = useState("all")
  const [supplierFilter, setSupplierFilter] = useState("all")
  const [statusFilter, setStatusFilter] = useState("all")
  // Cards are the default. The stored choice only changes this screen's layout.
  const [layout, setLayout] = useState<ProductLayout>(() => readProductLayout())
  const [editing, setEditing] = useState<Product | "new" | null>(null)
  const [statusTarget, setStatusTarget] = useState<Product | null>(null)
  const [expiryTarget, setExpiryTarget] = useState<Product | null>(null)
  const [expiryPolicy, setExpiryPolicy] = useState<"expiry_controlled" | "non_expiring">(
    "expiry_controlled",
  )
  const [billingTarget, setBillingTarget] = useState<Product | null>(null)
  const [billingUnit, setBillingUnit] = useState("nos")
  const [billedUnitsPerCase, setBilledUnitsPerCase] = useState("1")
  /** Net grams per piece; case weight is derived with billed units per case. */
  const [pieceWeightGrams, setPieceWeightGrams] = useState("")
  const [hsnTarget, setHsnTarget] = useState<Product | null>(null)
  const [hsnSacCode, setHsnSacCode] = useState("")
  const canClassifyExpiry = can("products.expiry_policy.manage")
  const canSetBilling = can("products.manage")
  // Product managers and Accounts can record the code printed on notes.
  const canSetHsn = can("products.manage") || can("statutory.config.prepare")
  const previewCaseWeight = caseWeightGrams(pieceWeightGrams, billedUnitsPerCase)
  const [debouncedSearch, setDebouncedSearch] = useState("")

  useEffect(() => {
    const handle = window.setTimeout(() => setDebouncedSearch(search.trim()), 200)
    return () => window.clearTimeout(handle)
  }, [search])

  const products = useQuery({
    queryKey: ["products-search", debouncedSearch, statusFilter],
    queryFn: () =>
      searchProducts({
        query: debouncedSearch,
        activeOnly: statusFilter === "active",
        // RPC caps at 200 so the full development catalogue still browses.
        limit: 200,
      }),
    ...catalogQuery,
  })
  const categories = useQuery({
    queryKey: ["product-categories"],
    queryFn: () =>
      loadRows<Named>("product_categories", "id, name, is_active", "name"),
    ...catalogQuery,
  })
  const suppliers = useQuery({
    queryKey: ["suppliers"],
    enabled: can("suppliers.read"),
    queryFn: () => loadRows<Named>("suppliers", "id, name, is_active", "name"),
    ...catalogQuery,
  })

  const save = useMutation({
    mutationFn: async ({ values, photoFile, removePhoto }: ProductSavePayload) => {
      const args = {
        product_sku: values.sku,
        product_name: values.name,
        next_supplier: emptyToNull(values.supplierId),
        next_category: emptyToNull(values.categoryId),
      }
      let productId: string
      if (editing === "new") {
        productId = await callRpc<string>("create_product", args)
      } else {
        if (!editing) return { warning: null }
        productId = editing.id
        await callRpc("update_product", { target_product: editing.id, ...args })
      }
      // HSN lives on its own writer so Accounts can record it without a full product edit.
      if (canSetHsn) {
        const nextCode = values.hsnSacCode.trim()
        const previousCode = editing === "new" ? "" : (editing.hsn_sac_code ?? "")
        if (nextCode !== previousCode) {
          await setProductHsnSac({
            productId,
            hsnSacCode: nextCode || null,
          })
        }
      }
      // Photo upload needs the saved product id, so it runs after create/update.
      // A photo failure still keeps the product; the operator can attach it on edit.
      try {
        if (photoFile) {
          await uploadProductPhoto(
            productId,
            photoFile,
            editing === "new" ? null : editing.image_url,
          )
        } else if (removePhoto && editing !== "new" && editing) {
          await clearProductPhoto(productId, editing.image_url)
        }
      } catch (error) {
        const detail = error instanceof Error ? error.message : "Try again."
        return {
          warning: `Product saved, but the image could not be stored. ${detail}`,
        }
      }
      return { warning: null }
    },
    onMutate: async ({ values }) => {
      if (!editing || editing === "new") return
      const previous = await optimisticPatchLists<Product>(
        queryClient,
        ["products-search"],
        (rows) =>
          rows.map((row) =>
            row.id === editing.id
              ? {
                  ...row,
                  sku: values.sku,
                  name: values.name,
                  supplier_id: values.supplierId || null,
                  category_id: values.categoryId || null,
                  hsn_sac_code: values.hsnSacCode.trim() || null,
                }
              : row,
          ),
      )
      setEditing(null)
      return { previous }
    },
    onSuccess: async (result) => {
      setEditing(null)
      if (result?.warning) notify.error(result.warning)
      else notify.success("Product saved")
      await invalidateProductCatalogs(queryClient)
    },
    onError: (error: Error, _values, context) => {
      rollbackPatchedLists(queryClient, context?.previous)
      notify.error(error.message)
    },
  })

  const toggle = useMutation({
    mutationFn: async (product: Product) => {
      await callRpc("set_product_active", {
        target_product: product.id,
        active: !product.is_active,
      })
    },
    onMutate: async (product) => {
      setStatusTarget(null)
      const previous = await optimisticPatchLists<Product>(
        queryClient,
        ["products-search"],
        (rows) =>
          rows.map((row) =>
            row.id === product.id ? { ...row, is_active: !product.is_active } : row,
          ),
      )
      return { previous }
    },
    onSuccess: async () => {
      notify.success("Product status updated")
      await invalidateProductCatalogs(queryClient)
    },
    onError: (error: Error, _product, context) => {
      rollbackPatchedLists(queryClient, context?.previous)
      notify.error(error.message)
    },
  })

  const classify = useMutation({
    mutationFn: async () => {
      if (!expiryTarget) return
      await callRpc("set_product_expiry_policy", {
        target_product: expiryTarget.id,
        new_policy: expiryPolicy,
      })
    },
    onSuccess: async () => {
      setExpiryTarget(null)
      notify.success("Expiry policy updated")
      await queryClient.invalidateQueries({ queryKey: ["products-search"] })
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const saveBilling = useMutation({
    mutationFn: async () => {
      if (!billingTarget) return
      const units = Number(billedUnitsPerCase)
      if (!Number.isFinite(units) || units <= 0) {
        throw new Error("Billed units per case must be greater than zero.")
      }
      const piece = pieceWeightGrams.trim() === "" ? null : Number(pieceWeightGrams)
      if (piece != null && (!Number.isFinite(piece) || piece <= 0)) {
        throw new Error("Piece weight must be greater than zero grams.")
      }
      await setProductBillingConversion({
        productId: billingTarget.id,
        billingUnit,
        billedUnitsPerCase: units,
        pieceWeightGrams: piece,
      })
    },
    onSuccess: async () => {
      setBillingTarget(null)
      notify.success("Billing conversion saved")
      await queryClient.invalidateQueries({ queryKey: ["products-search"] })
      await queryClient.invalidateQueries({ queryKey: ["product-by-id"] })
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const saveHsn = useMutation({
    mutationFn: async () => {
      if (!hsnTarget) return
      const cleaned = hsnSacCode.trim()
      if (cleaned && !/^[0-9]{4,8}$/.test(cleaned)) {
        throw new Error("HSN/SAC must be 4 to 8 digits.")
      }
      await setProductHsnSac({
        productId: hsnTarget.id,
        hsnSacCode: cleaned || null,
      })
    },
    onSuccess: async () => {
      setHsnTarget(null)
      notify.success("HSN/SAC saved")
      await queryClient.invalidateQueries({ queryKey: ["products-search"] })
      await queryClient.invalidateQueries({ queryKey: ["product-by-id"] })
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const categoryName = new Map((categories.data ?? []).map((row) => [row.id, row.name]))
  const supplierName = new Map((suppliers.data ?? []).map((row) => [row.id, row.name]))

  function chooseLayout(next: ProductLayout) {
    setLayout(next)
    writeProductLayout(next)
  }
  const visible = (products.data ?? []).filter((product) => {
    return (
      matchesStatus(statusFilter, product.is_active) &&
      (categoryFilter === "all" || product.category_id === categoryFilter) &&
      (supplierFilter === "all" || product.supplier_id === supplierFilter)
    )
  })

  return (
    <section>
      <PageHeader
        title="Products"
        description="A product is the master record. Stock is counted later in whole carton cases, and this screen does not store a quantity."
        action={
          can("products.manage") ? (
            <Button onClick={() => setEditing("new")}>New product</Button>
          ) : null
        }
      />
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <SearchField label="Search name or SKU" value={search} onChange={setSearch} />
        <FilterSelect label="Category" value={categoryFilter} onChange={setCategoryFilter}>
          <option value="all">All categories</option>
          {(categories.data ?? []).map((category) => (
            <option key={category.id} value={category.id}>
              {category.name}
            </option>
          ))}
        </FilterSelect>
        <FilterSelect label="Supplier" value={supplierFilter} onChange={setSupplierFilter}>
          <option value="all">All suppliers</option>
          {(suppliers.data ?? []).map((supplier) => (
            <option key={supplier.id} value={supplier.id}>
              {supplier.name}
            </option>
          ))}
        </FilterSelect>
        <FilterSelect label="Status" value={statusFilter} onChange={setStatusFilter}>
          <option value="all">All statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </FilterSelect>
      </div>
      <div className="mb-4 flex justify-end">
        <ProductLayoutToggle value={layout} onChange={chooseLayout} />
      </div>
      {products.isLoading && layout === "cards" ? (
        <ProductCardSkeletons />
      ) : layout === "list" || products.isLoading || products.error || visible.length === 0 ? (
        <RecordCard
          loading={products.isLoading}
          error={products.error}
          empty={visible.length === 0}
          emptyTitle="No products"
          emptyDescription="No products match this search. Type a SKU or name to search the full catalog."
        >
          <ul className="divide-y divide-slate-200/80">
            {visible.map((product) => {
              const packAmount = formatPackAmount(
                product.billed_units_per_case,
                product.billing_unit,
              )
              return (
              <li key={product.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <button
                  type="button"
                  className="text-left"
                  onClick={() => setEditing(product)}
                >
                  <span className="block text-sm font-medium">{product.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {product.sku}
                    {product.category_id ? ` · ${categoryName.get(product.category_id) ?? "Category"}` : ""}
                    {product.supplier_id ? ` · ${supplierName.get(product.supplier_id) ?? "Supplier"}` : ""}
                    {packAmount ? ` · ${packAmount}` : ""}
                    {product.hsn_sac_code
                      ? ` · HSN ${product.hsn_sac_code}`
                      : " · HSN missing"}
                    {` · ${product.expiry_policy ?? "unclassified"}`}
                  </span>
                </button>
                <span className="flex items-center gap-2">
                  <StatusBadge tone={product.is_active ? "success" : "neutral"}>
                    {product.is_active ? "Active" : "Inactive"}
                  </StatusBadge>
                  {canClassifyExpiry ? (
                    <Button
                      variant="outline"
                      onClick={() => {
                        setExpiryTarget(product)
                        setExpiryPolicy(product.expiry_policy ?? "expiry_controlled")
                      }}
                    >
                      Classify expiry
                    </Button>
                  ) : null}
                  {canSetBilling ? (
                    <Button
                      variant="outline"
                      onClick={() => {
                        void getProduct(product.id).then((full) => {
                          const next = full ?? product
                          setBillingTarget(next)
                          setBillingUnit(next.billing_unit ?? "nos")
                          setBilledUnitsPerCase(String(next.billed_units_per_case ?? "1"))
                          setPieceWeightGrams(
                            next.piece_weight_grams != null
                              ? String(next.piece_weight_grams)
                              : "",
                          )
                        })
                      }}
                    >
                      Billing units
                    </Button>
                  ) : null}
                  {canSetHsn ? (
                    <Button
                      variant="outline"
                      onClick={() => {
                        setHsnTarget(product)
                        setHsnSacCode(product.hsn_sac_code ?? "")
                      }}
                    >
                      HSN/SAC
                    </Button>
                  ) : null}
                  {can("products.manage") ? (
                    <Button variant="outline" onClick={() => setStatusTarget(product)}>
                      {product.is_active ? "Deactivate" : "Activate"}
                    </Button>
                  ) : null}
                </span>
              </li>
              )
            })}
          </ul>
        </RecordCard>
      ) : (
        <ProductCardGrid>
          {visible.map((product) => {
            const category = productRelationLabel(
              product.category_id,
              categoryName,
              "No category",
              "Category",
            )
            const supplier = productRelationLabel(
              product.supplier_id,
              supplierName,
              "No supplier",
              "Supplier",
            )
            return (
              <li key={product.id} className="min-w-0">
                <ProductCard
                  product={product}
                  categoryLabel={category.label}
                  supplierLabel={supplier.label}
                  categoryTintName={category.tintName}
                  canClassifyExpiry={canClassifyExpiry}
                  canSetBilling={canSetBilling}
                  canSetHsn={canSetHsn}
                  canManage={can("products.manage")}
                  onEdit={() => setEditing(product)}
                  onClassify={() => {
                    setExpiryTarget(product)
                    setExpiryPolicy(product.expiry_policy ?? "expiry_controlled")
                  }}
                  onBilling={() => {
                    void getProduct(product.id).then((full) => {
                      const next = full ?? product
                      setBillingTarget(next)
                      setBillingUnit(next.billing_unit ?? "nos")
                      setBilledUnitsPerCase(String(next.billed_units_per_case ?? "1"))
                      setPieceWeightGrams(
                        next.piece_weight_grams != null
                          ? String(next.piece_weight_grams)
                          : "",
                      )
                    })
                  }}
                  onHsn={() => {
                    setHsnTarget(product)
                    setHsnSacCode(product.hsn_sac_code ?? "")
                  }}
                  onToggleStatus={() => setStatusTarget(product)}
                />
              </li>
            )
          })}
        </ProductCardGrid>
      )}
      {editing ? (
        <ProductDialog
          key={editing === "new" ? "new" : editing.id}
          product={editing === "new" ? null : editing}
          categories={categories.data ?? []}
          suppliers={suppliers.data ?? []}
          canChooseSupplier={can("suppliers.read")}
          canSave={can("products.manage")}
          canSetHsn={canSetHsn}
          pending={save.isPending}
          onClose={() => setEditing(null)}
          onSave={(payload) => save.mutate(payload)}
        />
      ) : null}
      <ConfirmStatusDialog
        open={Boolean(statusTarget)}
        name={statusTarget?.name ?? "product"}
        active={Boolean(statusTarget?.is_active)}
        pending={toggle.isPending}
        onOpenChange={(open) => {
          if (!open) setStatusTarget(null)
        }}
        onConfirm={() => {
          if (statusTarget) toggle.mutate(statusTarget)
        }}
      />
      <AppModal
        open={Boolean(expiryTarget)}
        onOpenChange={(open) => {
          if (!open) setExpiryTarget(null)
        }}
        title="Classify expiry policy"
        description="Admin-only. Store Keepers cannot classify. Policy cannot change after lots exist for the product."
        footer={
          <>
            <Button variant="outline" onClick={() => setExpiryTarget(null)}>
              Cancel
            </Button>
            <Button disabled={classify.isPending || !expiryTarget} onClick={() => classify.mutate()}>
              Save policy
            </Button>
          </>
        }
      >
        <label className="grid gap-2 text-sm font-medium">
          Expiry policy
          <select
            className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal"
            value={expiryPolicy}
            onChange={(event) =>
              setExpiryPolicy(event.target.value as "expiry_controlled" | "non_expiring")
            }
          >
            <option value="expiry_controlled">Expiry controlled</option>
            <option value="non_expiring">Non-expiring</option>
          </select>
        </label>
      </AppModal>
      <AppModal
        open={Boolean(billingTarget)}
        onOpenChange={(open) => {
          if (!open) setBillingTarget(null)
        }}
        title="Billing conversion & weight"
        description="Stock stays in carton cases. Invoice billed quantity is shipped cases × units per case. Case weight is piece weight × units per case for delivery load planning."
        footer={
          <>
            <Button variant="outline" onClick={() => setBillingTarget(null)}>
              Cancel
            </Button>
            <Button
              disabled={saveBilling.isPending || !billingTarget}
              onClick={() => saveBilling.mutate()}
            >
              Save conversion
            </Button>
          </>
        }
      >
        <label className="grid gap-2 text-sm font-medium">
          Billing unit
          <input
            className="h-10 rounded-lg border border-input px-3 text-sm font-normal"
            value={billingUnit}
            onChange={(event) => setBillingUnit(event.target.value)}
          />
        </label>
        <label className="mt-3 grid gap-2 text-sm font-medium">
          Billed units per case
          <input
            className="h-10 rounded-lg border border-input px-3 text-sm font-normal"
            inputMode="decimal"
            value={billedUnitsPerCase}
            onChange={(event) => setBilledUnitsPerCase(event.target.value)}
          />
        </label>
        <label className="mt-3 grid gap-2 text-sm font-medium">
          Piece weight (grams)
          <input
            className="h-10 rounded-lg border border-input px-3 text-sm font-normal"
            inputMode="decimal"
            placeholder="e.g. 250"
            value={pieceWeightGrams}
            onChange={(event) => setPieceWeightGrams(event.target.value)}
          />
        </label>
        <p className="mt-2 text-xs text-muted-foreground">
          Case weight: {formatGrams(previewCaseWeight)}
          {previewCaseWeight == null
            ? " — set piece weight and units per case to calculate."
            : " (piece × units per case)"}
        </p>
      </AppModal>
      <AppModal
        open={Boolean(hsnTarget)}
        onOpenChange={(open) => {
          if (!open) setHsnTarget(null)
        }}
        title="HSN/SAC"
        description="This code is printed on delivery notes and invoice notes. Enter 4 to 8 digits. Leave it blank to clear."
        footer={
          <>
            <Button variant="outline" onClick={() => setHsnTarget(null)}>
              Cancel
            </Button>
            <Button
              disabled={saveHsn.isPending || !hsnTarget}
              onClick={() => saveHsn.mutate()}
            >
              Save HSN/SAC
            </Button>
          </>
        }
      >
        <label className="grid gap-2 text-sm font-medium">
          HSN/SAC code
          <input
            className="h-10 rounded-lg border border-input px-3 text-sm font-normal"
            inputMode="numeric"
            autoComplete="off"
            value={hsnSacCode}
            onChange={(event) => setHsnSacCode(event.target.value)}
          />
        </label>
      </AppModal>
    </section>
  )
}

function ProductDialog({
  product,
  categories,
  suppliers,
  canChooseSupplier,
  canSave,
  canSetHsn,
  pending,
  onClose,
  onSave,
}: {
  product: Product | null
  categories: Named[]
  suppliers: Named[]
  canChooseSupplier: boolean
  canSave: boolean
  canSetHsn: boolean
  pending: boolean
  onClose: () => void
  onSave: (payload: ProductSavePayload) => void
}) {
  const form = useForm<ProductValues>({
    resolver: zodResolver(productSchema),
    defaultValues: product
      ? {
          name: product.name,
          sku: product.sku,
          categoryId: product.category_id ?? "",
          supplierId: product.supplier_id ?? "",
          hsnSacCode: product.hsn_sac_code ?? "",
        }
      : emptyValues,
  })
  const [photoFile, setPhotoFile] = useState<File | null>(null)
  const [photoPreview, setPhotoPreview] = useState<string | null>(product?.image_url ?? null)
  const [removePhoto, setRemovePhoto] = useState(false)
  const [photoError, setPhotoError] = useState<string | null>(null)
  const { isDirty: productDirty } = form.formState
  const photoDirty = Boolean(photoFile) || removePhoto
  useUnsavedWorkGuard("product-form", productDirty || photoDirty)

  useEffect(() => {
    if (!photoFile) return
    const url = URL.createObjectURL(photoFile)
    setPhotoPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [photoFile])

  function choosePhoto(file: File | null) {
    if (!file) return
    const problem = productPhotoProblem(file)
    if (problem) {
      setPhotoError(problem)
      setPhotoFile(null)
      return
    }
    setPhotoError(null)
    setPhotoFile(file)
    setRemovePhoto(false)
  }

  function clearChosenPhoto() {
    setPhotoFile(null)
    setPhotoError(null)
    if (product?.image_url) {
      setRemovePhoto(true)
      setPhotoPreview(null)
      return
    }
    setPhotoPreview(null)
  }

  return (
    <AppModal
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={product ? product.name : "New product"}
      description="Category, supplier, and image are optional. The inventory unit is one carton case."
      contentClassName="max-h-[min(90vh,44rem)] overflow-y-auto"
      footer={
        canSave ? (
          <>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" form="product-form" disabled={pending}>
              Save
            </Button>
          </>
        ) : (
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        )
      }
    >
      <form
        id="product-form"
        className="grid gap-3"
        onSubmit={form.handleSubmit((values) =>
          onSave({ values, photoFile, removePhoto }),
        )}
      >
        <TextField label="Product name" {...form.register("name")} error={form.formState.errors.name?.message} disabled={!canSave} />
        <TextField label="SKU" {...form.register("sku")} error={form.formState.errors.sku?.message} disabled={!canSave} />
        <div className="grid gap-2">
          <label className="grid gap-2 text-sm font-medium">
            Product image
            <Input
              type="file"
              accept={PRODUCT_PHOTO_ACCEPT}
              disabled={!canSave || pending}
              aria-label="Product image"
              className="h-10 py-1.5 file:mr-3"
              onChange={(event) => {
                choosePhoto(event.target.files?.[0] ?? null)
                event.target.value = ""
              }}
            />
          </label>
          <p className="text-xs text-muted-foreground">
            Optional. JPEG, PNG, or WebP, up to 5 MB.
          </p>
          {photoPreview ? (
            <img
              src={photoPreview}
              alt=""
              className="h-28 w-full rounded-lg bg-slate-50 object-contain ring-1 ring-slate-200/80"
            />
          ) : null}
          {photoPreview && canSave ? (
            <Button type="button" variant="outline" onClick={clearChosenPhoto}>
              Remove image
            </Button>
          ) : null}
          {photoError ? (
            <p role="alert" className="text-sm text-destructive">
              {photoError}
            </p>
          ) : null}
        </div>
        <TextField
          label="HSN/SAC"
          inputMode="numeric"
          {...form.register("hsnSacCode")}
          error={form.formState.errors.hsnSacCode?.message}
          disabled={!canSave || !canSetHsn}
        />
        <label className="grid gap-2 text-sm">
          Category
          <FilterSelect
            label="Category"
            value={form.watch("categoryId")}
            onChange={(value) => form.setValue("categoryId", value)}
          >
            <option value="">No category</option>
            {categories
              .filter((category) => category.is_active || category.id === product?.category_id)
              .map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
          </FilterSelect>
        </label>
        {canChooseSupplier ? (
          <label className="grid gap-2 text-sm">
            Supplier
            <FilterSelect
              label="Supplier"
              value={form.watch("supplierId")}
              onChange={(value) => form.setValue("supplierId", value)}
            >
              <option value="">No supplier</option>
              {suppliers
                .filter((supplier) => supplier.is_active || supplier.id === product?.supplier_id)
                .map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>
                    {supplier.name}
                  </option>
                ))}
            </FilterSelect>
          </label>
        ) : (
          <p className="text-sm text-muted-foreground">
            Supplier choices are hidden because this account cannot read suppliers. The product can be saved without one.
          </p>
        )}
      </form>
    </AppModal>
  )
}

export function RecordCard({
  loading,
  error,
  empty,
  emptyTitle,
  emptyDescription,
  children,
}: {
  loading: boolean
  error: unknown
  empty: boolean
  emptyTitle: string
  emptyDescription: string
  children: ReactNode
}) {
  return (
    <div className="rounded-2xl bg-white ring-1 ring-slate-200/80">
      {loading ? (
        <LoadingBlock label="Loading records" />
      ) : error ? (
        <EmptyState
          icon={Package}
          title="Records could not be loaded"
          description={error instanceof Error ? error.message : "Try again."}
        />
      ) : empty ? (
        <EmptyState icon={Package} title={emptyTitle} description={emptyDescription} />
      ) : (
        children
      )}
    </div>
  )
}