import type { QueryClient } from "@tanstack/react-query"

/** Shop masters feed order pickers, collections, and statutory lists. */
export function invalidateShopCatalogs(queryClient: QueryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: ["shops"] }),
    queryClient.invalidateQueries({ queryKey: ["order-shops"] }),
    queryClient.invalidateQueries({ queryKey: ["shops", "route-names"] }),
    queryClient.invalidateQueries({ queryKey: ["shop-collections"] }),
    queryClient.invalidateQueries({ queryKey: ["collection-routes"] }),
    queryClient.invalidateQueries({ queryKey: ["shop-route-memberships"] }),
  ])
}

export function invalidateProductCatalogs(queryClient: QueryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: ["products-search"] }),
    queryClient.invalidateQueries({ queryKey: ["product-search"] }),
    queryClient.invalidateQueries({ queryKey: ["product-by-id"] }),
    queryClient.invalidateQueries({ queryKey: ["order-products"] }),
    queryClient.invalidateQueries({ queryKey: ["supplier-products"] }),
  ])
}

export function invalidateSupplierCatalogs(queryClient: QueryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: ["suppliers"] }),
    queryClient.invalidateQueries({ queryKey: ["email-restock-suppliers"] }),
    queryClient.invalidateQueries({ queryKey: ["supplier-products"] }),
  ])
}

export function invalidateCategoryCatalogs(queryClient: QueryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: ["product-categories"] }),
    queryClient.invalidateQueries({ queryKey: ["products-search"] }),
  ])
}

export function invalidateVehicleCatalogs(queryClient: QueryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: ["vehicles"] }),
    queryClient.invalidateQueries({ queryKey: ["plan-vehicles"] }),
    queryClient.invalidateQueries({ queryKey: ["assignable-vehicles"] }),
    queryClient.invalidateQueries({ queryKey: ["route-day-crew"] }),
  ])
}
