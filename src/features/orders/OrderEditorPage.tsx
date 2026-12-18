import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate, useParams } from "react-router"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { Button } from "@/components/ui/button"
import { HoldReasonCallout } from "@/features/orders/HoldReasonCallout"
import { OrderForm, type OrderFormValues } from "@/features/orders/OrderForm"
import { useDocumentTitle } from "@/hooks/use-document-title"
import { useAccess } from "@/lib/access/use-access"
import { useAuth } from "@/hooks/use-auth"
import {
  clearOrderVoiceNote,
  createOrder,
  getOrder,
  loadOrderProductCompanies,
  loadOrderRoutes,
  loadOrderShopRouteMemberships,
  loadOrderShops,
  setOrder,
  uploadOrderVoiceNote,
} from "@/lib/orders/api"

async function persistVoiceNote(
  orderId: string,
  values: OrderFormValues,
) {
  // Order taker only: upload a new take, or clear a previously saved note.
  if (values.voiceNoteBlob) {
    await uploadOrderVoiceNote(orderId, values.voiceNoteBlob)
    return
  }
  if (values.clearVoiceNote) {
    await clearOrderVoiceNote(orderId)
  }
}

export function NewOrderPage() {
  useDocumentTitle("New order")
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { can } = useAccess()
  const simplified = can("orders.capture") && !can("orders.verify")
  const shops = useQuery({ queryKey: ["order-shops"], queryFn: loadOrderShops })
  const routes = useQuery({ queryKey: ["order-routes"], queryFn: loadOrderRoutes })
  const memberships = useQuery({
    queryKey: ["order-shop-route-memberships"],
    queryFn: loadOrderShopRouteMemberships,
  })
  const companies = useQuery({
    queryKey: ["order-product-companies"],
    queryFn: loadOrderProductCompanies,
  })
  const create = useMutation({
    mutationFn: async (values: OrderFormValues) => {
      const created = await createOrder({
        shopId: values.shopId,
        source: values.source,
        notes: values.notes,
        lines: values.lines,
        idempotencyKey: `ord-${crypto.randomUUID()}`,
      })
      await persistVoiceNote(created.order.id, values)
      return created
    },
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: ["orders"] })
      navigate(`/orders/${created.order.id}`)
    },
  })

  if (!can("orders.capture")) {
    return null
  }

  const catalogLoading =
    shops.isLoading || routes.isLoading || memberships.isLoading || companies.isLoading
  const catalogError =
    shops.error ?? routes.error ?? memberships.error ?? companies.error
  const catalogReady = shops.data && routes.data && memberships.data && companies.data

  return (
    <section className="min-w-0">
      <PageHeader
        title="New order"
        description={
          simplified
            ? "Choose the route and shop, then company and products. Enter cases, pieces, or both. Notes are optional. Stock is not reserved."
            : "Pick a route, shop, and product company. Stock is not reserved."
        }
        action={
          <Button asChild variant="outline">
            <Link to="/orders">Back to orders</Link>
          </Button>
        }
      />
      {catalogLoading ? <LoadingBlock label="Loading catalog" /> : null}
      {catalogError ? (
        <p role="alert" className="text-sm text-destructive">
          {catalogError.message}
        </p>
      ) : null}
      {catalogReady ? (
        <OrderForm
          shops={shops.data}
          routes={routes.data}
          memberships={memberships.data}
          companies={companies.data}
          products={[]}
          simplified={simplified}
          initial={{
            shopId: "",
            source: can("orders.verify") ? "accounts" : "salesperson",
            notes: "",
            lines: [{ product_id: "", requested_cases: 1 }],
            voiceNoteBlob: null,
            clearVoiceNote: false,
          }}
          submitLabel="Create draft"
          pending={create.isPending}
          error={create.error?.message ?? null}
          onSubmit={(values) => create.mutate(values)}
        />
      ) : null}
    </section>
  )
}

export function EditOrderPage() {
  const { orderId = "" } = useParams()
  useDocumentTitle("Edit order")
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { session } = useAuth()
  const { can } = useAccess()
  const simplified = can("orders.capture") && !can("orders.verify")
  const detail = useQuery({
    queryKey: ["order", orderId],
    queryFn: () => getOrder(orderId),
    enabled: orderId !== "",
  })
  const shops = useQuery({ queryKey: ["order-shops"], queryFn: loadOrderShops })
  const routes = useQuery({ queryKey: ["order-routes"], queryFn: loadOrderRoutes })
  const memberships = useQuery({
    queryKey: ["order-shop-route-memberships"],
    queryFn: loadOrderShopRouteMemberships,
  })
  const companies = useQuery({
    queryKey: ["order-product-companies"],
    queryFn: loadOrderProductCompanies,
  })
  const save = useMutation({
    mutationFn: async (values: OrderFormValues) => {
      if (!detail.data) {
        throw new Error("Order is not loaded.")
      }
      const updated = await setOrder({
        orderId,
        expectedVersion: detail.data.order.version,
        shopId: values.shopId,
        source: values.source,
        notes: values.notes,
        lines: values.lines,
        idempotencyKey: `ord-edit-${crypto.randomUUID()}`,
      })
      await persistVoiceNote(updated.order.id, values)
      return updated
    },
    onSuccess: async (updated) => {
      await queryClient.invalidateQueries({ queryKey: ["orders"] })
      await queryClient.invalidateQueries({ queryKey: ["order", orderId] })
      navigate(`/orders/${updated.order.id}`)
    },
  })
  const order = detail.data?.order
  const editable =
    order &&
    session?.user.id === order.created_by &&
    (order.status === "draft" || order.status === "held")
  const catalogLoading =
    shops.isLoading || routes.isLoading || memberships.isLoading || companies.isLoading
  const catalogError =
    shops.error ?? routes.error ?? memberships.error ?? companies.error
  const catalogReady = shops.data && routes.data && memberships.data && companies.data

  return (
    <section className="min-w-0">
      <PageHeader
        title={order ? `Edit ${order.order_number}` : "Edit order"}
        description={
          simplified
            ? "Update the route, shop, company, and product lines. Status stays the same."
            : "Replace the route, shop, company, source, and product lines. Status stays the same."
        }
        action={
          <Button asChild variant="outline">
            <Link to={orderId !== "" ? `/orders/${orderId}` : "/orders"}>
              Back to order
            </Link>
          </Button>
        }
      />
      {detail.isLoading || catalogLoading ? (
        <LoadingBlock label="Loading order" />
      ) : null}
      {detail.error || catalogError ? (
        <p role="alert" className="text-sm text-destructive">
          {(detail.error ?? catalogError)?.message}
        </p>
      ) : null}
      {order && !editable ? (
        <p role="alert" className="text-sm text-destructive">
          Only the creator can edit a draft or held order.
        </p>
      ) : null}
      {/* Show the hold reason while the creator corrects a held order. */}
      {editable && detail.data ? (
        <HoldReasonCallout order={detail.data.order} events={detail.data.events} className="mb-4" />
      ) : null}
      {editable && detail.data && catalogReady ? (
        <OrderForm
          shops={shops.data}
          routes={routes.data}
          memberships={memberships.data}
          companies={companies.data}
          products={[]}
          simplified={simplified}
          existingVoiceNotePath={order.voice_note_path ?? null}
          initial={{
            shopId: order.shop_id,
            source: order.source,
            notes: order.notes ?? "",
            lines: detail.data.lines.map((line) => ({
              product_id: line.product_id,
              requested_cases: line.requested_cases,
            })),
            voiceNoteBlob: null,
            clearVoiceNote: false,
          }}
          submitLabel="Save changes"
          pending={save.isPending}
          error={save.error?.message ?? null}
          onSubmit={(values) => save.mutate(values)}
        />
      ) : null}
    </section>
  )
}
