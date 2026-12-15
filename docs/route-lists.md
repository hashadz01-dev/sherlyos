# Routes master and route lists

**Master data → Routes** (`/masters/routes`, needs `shops.read` for the screen and `shops.read_all` to see active shops on each route) shows every geographic sales-visit route, grouped by **route list** and laid out by weekday like the paper route sheets, with each route's shops in visit order. It is read-only. Shops are still assigned to routes from **Shops**.

A route list is a label on the route (`sales_routes.route_list`). It does not assign a salesperson: shop ownership stays on `shop_salesperson_assignments`, and nothing here touches stock, prices or orders.

## Route lists

| Route list | Routes (weekday) | Source |
|---|---|---|
| Tom | Thevara (Mon), Vyttila (Tue), Nettoor / Panangad (Wed), Manjummel / Vennala (Thu), Karukappally (Fri), Thripunithura (Sat) | M8.2A import |
| Liji | Palarivattom (Mon), Kadavanthra (Tue), Kaloor (Wed), Kalamassery (Thu), KKD-1 (Fri), Ernakulam (Sat), Market (Sat) | M8.2A import |
| Mahin Manoj | Varapuzha (Mon, 52 shops), Vypin (Tue, 37), Kadavantra / Kaloor / MKT (Wed, 11), Cheranaloor / Mannumal / Muppatadam (Thu, 45), Kakkand / Karukapally (Fri, 35), Tripunithura / Udayamperoor (Sat, 39) | Route sheet image |
| Arun | Kumbalangi (Mon, 44), Thoppumpady / Mundamveli (Tue, 27), Chullikkal (Wed, 40), Cheranalloor (Thu, 62), Kakkanad (Fri, 42), Kochi (Sat, 47) | `ROUTE LIST ARUN.xlsx` |

## Files

- `supabase/migrations/20261203180000_sales_route_lists.sql` adds `route_list`, labels the existing routes, and adds the Mahin Manoj and Arun routes (Chullikkal gets Wednesday and the Arun label).
- `data/imports/routes/route_shop_rows.csv` holds the 441 new visit rows (`route_code, visit_sequence, shop_name, source`).
- `data/imports/routes/apply-route-lists.sql` creates the shops and route memberships. It refuses to run twice. Shops are name only and keyed by route + name, as in M8.2A, so the same name on two routes is two shops (for example Cheranaloor on Mahin Manoj's list and Cheranalloor on Arun's).
- `data/imports/routes/chullikkal_arun_excel.csv` is the clean Chullikkal list from the workbook.

## Chullikkal

Chullikkal was imported earlier from a scan. The same script now corrects it from Arun's workbook: `MARYA STORE` becomes `MARIYA STORE`, `SWING ISLAND` becomes `DINING ISLAND`, and `AMAL STORES` (visit 28) is added, so the route has 40 shops in the workbook's order.

## Check against the paper sheet

The Arun names come from the workbook as typed. The Mahin Manoj names were read from a low-resolution image, so some spellings may be off. These are the ones to confirm first: `NEW SAPHIRE BHAKALA`, `ALTRA PLES`, `THEKKINIATH STR`, `SANTOSH AYAM,PILLY`, `RELXAX BAKERY`, `MURALI STOREE`, `LOIGHT HOUSE`, `CHAKKAPAN`, `KATTAKATU`, `KANIJJATHIL`, `NANDANM EDAYAR`, `ONE HELATH.`, `TK SLEEBA`, `VIJAYALSKHMI CATRING`, `ARUVELI PROVION`, `NEETHI STR PEETA`. Route headings were spelled out in full (the sheet reads `TRIPUNIRTURA/ UDAYAMBEROOR`).
