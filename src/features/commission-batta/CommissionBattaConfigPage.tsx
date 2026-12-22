/**
 * Commission config. Rates and shop rules are editable so Accounts can
 * change collection, delivery and OT amounts without a code change.
 */
import { useEffect, useMemo, useState } from "react"
import { Link } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { EmptyState } from "@/components/shared/EmptyState"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { Button } from "@/components/ui/button"
import { inputClass, tableShellClass, thClass } from "@/features/purchasing/components/styles"
import { useDocumentTitle } from "@/hooks/use-document-title"
import {
  commissionBattaKeys,
  getCommissionSettings,
  listCommissionShops,
  saveCommissionSettings,
  saveCommissionShopRule,
  type CommissionSettings,
} from "@/lib/commission-batta/api"
import { notify } from "@/lib/utilities/notify"

/** Shop rules show ten rows at a time. */
const SHOP_RULES_PAGE_SIZE = 10

const rateFields: { key: keyof CommissionSettings; label: string }[] = [
  { key: "collection_rate_pct", label: "Collection commission %" },
  { key: "delivery_full_rate_pct", label: "Full unloading %" },
  { key: "delivery_supported_rate_pct", label: "Supported unloading %" },
  { key: "ot_grace_minutes", label: "OT starts after shift end (minutes)" },
  { key: "ot_driver_hourly", label: "Driver OT per hour (₹)" },
  { key: "ot_helper_hourly", label: "Helper OT per hour (₹)" },
  { key: "batta_short_driver", label: "Short route driver batta (₹)" },
  { key: "batta_short_helper", label: "Short route helper batta (₹)" },
  { key: "batta_long_driver", label: "Long route driver batta (₹)" },
  { key: "batta_long_helper", label: "Long route helper batta (₹)" },
]

export function CommissionBattaConfigPage() {
  useDocumentTitle("Commission config")
  const queryClient = useQueryClient()
  const settings = useQuery({
    queryKey: commissionBattaKeys.settings(),
    queryFn: getCommissionSettings,
  })
  const shops = useQuery({
    queryKey: commissionBattaKeys.shops(),
    queryFn: listCommissionShops,
  })
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [shopQuery, setShopQuery] = useState("")
  const [shopPage, setShopPage] = useState(1)

  useEffect(() => {
    if (!settings.data) return
    const next: Record<string, string> = {}
    for (const field of rateFields) {
      next[field.key] = String(settings.data[field.key] ?? "")
    }
    setDraft(next)
  }, [settings.data])

  const canManage = settings.data?.can_manage === true

  const saveRates = useMutation({
    mutationFn: () => {
      const payload: Record<string, number> = {}
      for (const field of rateFields) {
        payload[field.key] = Number(draft[field.key])
      }
      return saveCommissionSettings(payload)
    },
    onSuccess: async () => {
      notify.success("Commission rates saved.")
      await queryClient.invalidateQueries({ queryKey: commissionBattaKeys.all })
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const saveShop = useMutation({
    mutationFn: saveCommissionShopRule,
    onSuccess: async () => {
      notify.success("Shop rule saved.")
      await queryClient.invalidateQueries({ queryKey: commissionBattaKeys.all })
    },
    onError: (error: Error) => notify.error(error.message),
  })

  const visibleShops = useMemo(
    () =>
      (shops.data ?? []).filter((shop) =>
        shop.name.toLowerCase().includes(shopQuery.trim().toLowerCase()),
      ),
    [shops.data, shopQuery],
  )
  const shopPageCount = Math.max(1, Math.ceil(visibleShops.length / SHOP_RULES_PAGE_SIZE))
  const currentShopPage = Math.min(shopPage, shopPageCount)
  const pagedShops = visibleShops.slice(
    (currentShopPage - 1) * SHOP_RULES_PAGE_SIZE,
    currentShopPage * SHOP_RULES_PAGE_SIZE,
  )

  useEffect(() => {
    if (shopPage > shopPageCount) setShopPage(shopPageCount)
  }, [shopPage, shopPageCount])

  return (
    <section className="min-w-0 space-y-5">
      <PageHeader
        title="Commission config"
        description="Change the rates used for monthly commission and batta. Sales brand targets stay on Sales Commission."
        action={
          <Button type="button" variant="outline" asChild>
            <Link to="/commission-batta">Back to month</Link>
          </Button>
        }
      />

      {settings.isLoading ? (
        <LoadingBlock />
      ) : settings.isError ? (
        <EmptyState title="Config could not be loaded" description={settings.error.message} />
      ) : (
        <div className="rounded-2xl bg-card p-4 ring-1 ring-border sm:p-5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {rateFields.map((field) => (
              <label key={field.key} className="space-y-1 text-sm">
                <span className="text-muted-foreground">{field.label}</span>
                <input
                  className={inputClass}
                  value={draft[field.key] ?? ""}
                  disabled={!canManage}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, [field.key]: event.target.value }))
                  }
                  aria-label={field.label}
                />
              </label>
            ))}
          </div>
          {canManage ? (
            <div className="mt-4 flex justify-end">
              <Button type="button" onClick={() => saveRates.mutate()} disabled={saveRates.isPending}>
                Save rates
              </Button>
            </div>
          ) : null}
        </div>
      )}

      <div className="rounded-2xl bg-card p-4 ring-1 ring-border sm:p-5">
        <h2 className="text-base font-semibold text-navy">Shop rules</h2>
        <p className="text-sm text-muted-foreground">
          Mark supported unloading for shops such as Lulu and More, set the route band used for batta, and turn off OT for those shops.
        </p>
        <input
          className={`${inputClass} mt-3 max-w-sm`}
          placeholder="Search shops"
          value={shopQuery}
          onChange={(event) => {
            setShopQuery(event.target.value)
            setShopPage(1)
          }}
          aria-label="Search shops"
        />
        {visibleShops.length > 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            Showing {pagedShops.length} of {visibleShops.length} shops.
          </p>
        ) : null}
        {shops.isLoading ? (
          <LoadingBlock />
        ) : (
          <div className={`${tableShellClass} mt-3`}>
            <table className="w-full min-w-[36rem] text-left text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th className={thClass}>Shop</th>
                  <th className={thClass}>Unloading</th>
                  <th className={thClass}>Route</th>
                  <th className={thClass}>OT</th>
                </tr>
              </thead>
              <tbody>
                {pagedShops.map((shop) => (
                  <tr key={shop.shop_id} className="border-b border-border/70">
                    <td className="px-4 py-2.5">{shop.name}</td>
                    <td className="px-4 py-2.5">
                      <select
                        className={inputClass}
                        value={shop.unloading_mode}
                        disabled={!canManage || saveShop.isPending}
                        aria-label={`${shop.name} unloading`}
                        onChange={(event) =>
                          saveShop.mutate({
                            shop_id: shop.shop_id,
                            unloading_mode: event.target.value,
                            route_band: shop.route_band,
                            ot_exempt: shop.ot_exempt,
                          })
                        }
                      >
                        <option value="full">Full unloading</option>
                        <option value="supported">Supported</option>
                      </select>
                    </td>
                    <td className="px-4 py-2.5">
                      <select
                        className={inputClass}
                        value={shop.route_band}
                        disabled={!canManage || saveShop.isPending}
                        aria-label={`${shop.name} route`}
                        onChange={(event) =>
                          saveShop.mutate({
                            shop_id: shop.shop_id,
                            unloading_mode: shop.unloading_mode,
                            route_band: event.target.value,
                            ot_exempt: shop.ot_exempt,
                          })
                        }
                      >
                        <option value="short">Short</option>
                        <option value="long">Long</option>
                      </select>
                    </td>
                    <td className="px-4 py-2.5">
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={shop.ot_exempt}
                          disabled={!canManage || saveShop.isPending}
                          aria-label={`${shop.name} no OT`}
                          onChange={(event) =>
                            saveShop.mutate({
                              shop_id: shop.shop_id,
                              unloading_mode: shop.unloading_mode,
                              route_band: shop.route_band,
                              ot_exempt: event.target.checked,
                            })
                          }
                        />
                        No OT
                      </label>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {shopPageCount > 1 ? (
          <div className="mt-3 flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={currentShopPage <= 1}
              onClick={() => setShopPage((page) => Math.max(1, page - 1))}
            >
              Previous
            </Button>
            <span className="text-sm text-muted-foreground">
              Page {currentShopPage} of {shopPageCount}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={currentShopPage >= shopPageCount}
              onClick={() => setShopPage((page) => Math.min(shopPageCount, page + 1))}
            >
              Next
            </Button>
          </div>
        ) : null}
      </div>
    </section>
  )
}
