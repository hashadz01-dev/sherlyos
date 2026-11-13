/**
 * Builds a single-statement M8.3C import SQL (JWT context + import_employees_batch).
 */
import fs from "node:fs"

const rows = JSON.parse(
  fs.readFileSync("docs/_m83c-import-payload.json", "utf8"),
).map((r) => ({
  employee_code: r.employee_code,
  full_name: r.full_name,
  designation: r.designation,
  designation_source: r.designation_source,
}))

const payloadLiteral = JSON.stringify(rows).replaceAll("'", "''")
const adminId = "0da69189-b79a-46b5-8784-c04048b1c115"
const claims = JSON.stringify({
  sub: adminId,
  role: "authenticated",
  email: "admin@sherlysgroup.com",
}).replaceAll("'", "''")

const sql = `with ctx as (
  select
    set_config('request.jwt.claim.sub', '${adminId}', true) as sub_set,
    set_config('request.jwt.claims', '${claims}', true) as claims_set
),
auth_check as (
  select
    auth.uid() as auth_uid,
    app_private.has_permission('employees.manage') as can_manage
  from ctx
),
guard as (
  select
    case
      when auth_uid is distinct from '${adminId}'::uuid
        then (select err from (select 1 / 0 as err) s)
      when not can_manage
        then (select err from (select 1 / 0 as err) s)
      else 1
    end as ok
  from auth_check
),
imported as (
  select public.import_employees_batch('${payloadLiteral}'::jsonb) as import_result
  from guard
)
select
  (select auth_uid from auth_check) as auth_uid,
  (select can_manage from auth_check) as can_manage,
  import_result
from imported;
`

fs.writeFileSync("docs/_m83c-import.sql", sql, "utf8")
console.log(
  JSON.stringify({
    rows: rows.length,
    sqlBytes: Buffer.byteLength(sql),
    firstCode: rows[0]?.employee_code,
    lastCode: rows[44]?.employee_code,
  }),
)
