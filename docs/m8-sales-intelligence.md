# Sales Intelligence

Separate Workspace module from M4 operational **Reports**. Commercial volume by salesperson, SKU, sales route, and shop.

## Placement

- Nav: **Workspace → Sales Intelligence** (`/sales-intelligence`)
- Not Overview (operations snapshot stays warehouse KPIs)
- Not mixed into `/reports` pills (inventory / dispatch / refill stay operational)

## Metric

**Delivered carton cases** from `stock_dispatch_outcome_lines` after proof of delivery (`stock_consumed` + `delivered_at`).

- Salesperson = `orders.created_by` (same as M4 order reports)
- Route = primary `shop_sales_route_memberships` row (lowest `visit_sequence`)
- Not invoice amounts (GST issuance still blocked; shop Sales Statement stays on shop detail)

## Permission

`sales.intelligence.read` — Admin, Accounts, Godown Manager.

Also accepted: `operations.monitor`, `orders.verify`.

## RPCs

| RPC | Purpose |
|---|---|
| `list_sales_salesperson_report` | Performance by order creator |
| `list_sales_sku_report` | Best-selling SKUs |
| `list_sales_route_report` | Area / sales-route volume |
| `list_sales_shop_report` | Shop-wise volume |
| `list_sales_shop_sku_report` | Top N SKUs per shop |
| `list_sales_intelligence_options` | Active sales routes for filters |
| `export_sales_intelligence_report` | CSV (5000-row cap) |

Migration: `supabase/migrations/20261113160000_sales_intelligence.sql`.
