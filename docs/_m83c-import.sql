with ctx as (
  select
    set_config('request.jwt.claim.sub', '0da69189-b79a-46b5-8784-c04048b1c115', true) as sub_set,
    set_config('request.jwt.claims', '{"sub":"0da69189-b79a-46b5-8784-c04048b1c115","role":"authenticated","email":"admin@sherlysgroup.com"}', true) as claims_set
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
      when auth_uid is distinct from '0da69189-b79a-46b5-8784-c04048b1c115'::uuid
        then (select err from (select 1 / 0 as err) s)
      when not can_manage
        then (select err from (select 1 / 0 as err) s)
      else 1
    end as ok
  from auth_check
),
imported as (
  select public.import_employees_batch('[{"employee_code":"EMP-0001","full_name":"Liju. V. L.","designation":"Sales Executive","designation_source":null},{"employee_code":"EMP-0002","full_name":"Jithin (N J JACOB)","designation":"Store Keeper","designation_source":null},{"employee_code":"EMP-0003","full_name":"Saiju. T. D.","designation":"Driver","designation_source":null},{"employee_code":"EMP-0004","full_name":"Satheesh Chandran","designation":"Store Keeper","designation_source":null},{"employee_code":"EMP-0005","full_name":"Mohanan  K","designation":"Store Keeper","designation_source":null},{"employee_code":"EMP-0006","full_name":"Arun A R","designation":"Sales Executive","designation_source":null},{"employee_code":"EMP-0007","full_name":"Mukesh M","designation":"Helper","designation_source":null},{"employee_code":"EMP-0008","full_name":"Shini Shajan","designation":"Accounts Assistant","designation_source":null},{"employee_code":"EMP-0009","full_name":"Ramakrishnan. S.","designation":"Senior Accountant","designation_source":null},{"employee_code":"EMP-0010","full_name":"Rani Maijo","designation":"Accountant","designation_source":null},{"employee_code":"EMP-0011","full_name":"Vijumon","designation":"Driver","designation_source":null},{"employee_code":"EMP-0012","full_name":"Tinson Jos","designation":"Driver","designation_source":null},{"employee_code":"EMP-0013","full_name":"Jos sylesh","designation":"Driver","designation_source":null},{"employee_code":"EMP-0014","full_name":"Nevin Joseph T J","designation":"Helper","designation_source":null},{"employee_code":"EMP-0015","full_name":"Sanjay M.S","designation":"Driver","designation_source":null},{"employee_code":"EMP-0016","full_name":"Ajith Ancil","designation":"Assist. Manager","designation_source":null},{"employee_code":"EMP-0017","full_name":"Toms P Jose","designation":"Sales Executive","designation_source":null},{"employee_code":"EMP-0018","full_name":"Binoy Manuel M.M","designation":"Driver","designation_source":null},{"employee_code":"EMP-0019","full_name":"Jeswin Peter","designation":"Driver","designation_source":null},{"employee_code":"EMP-0020","full_name":"Shiji Lal","designation":"Accounts Assistant","designation_source":null},{"employee_code":"EMP-0021","full_name":"Rajeev Raju","designation":"Driver","designation_source":null},{"employee_code":"EMP-0022","full_name":"Simimol K.O","designation":"Accounts Assistant","designation_source":null},{"employee_code":"EMP-0023","full_name":"Mahin C.M","designation":"Sales Executive","designation_source":null},{"employee_code":"EMP-0024","full_name":"Jithin Antony P.A","designation":"Helper","designation_source":null},{"employee_code":"EMP-0025","full_name":"Vishwanath Pai","designation":"Accounts Assistant","designation_source":null},{"employee_code":"EMP-0026","full_name":"Dasmat","designation":"Helper","designation_source":null},{"employee_code":"EMP-0027","full_name":"Dhanya S Kammath","designation":"Accounts Assistant","designation_source":null},{"employee_code":"EMP-0028","full_name":"Isthaliush","designation":"Helper","designation_source":null},{"employee_code":"EMP-0029","full_name":"Nikulash Tudu","designation":"Helper","designation_source":null},{"employee_code":"EMP-0030","full_name":"Santhosh kisku","designation":"Office staff","designation_source":null},{"employee_code":"EMP-0031","full_name":"Filiman","designation":"Helper","designation_source":null},{"employee_code":"EMP-0032","full_name":"Sorkar Hasda","designation":"Helper","designation_source":null},{"employee_code":"EMP-0033","full_name":"Dhanveer","designation":"Helper","designation_source":null},{"employee_code":"EMP-0034","full_name":"Agnesious Tudu","designation":"Helper","designation_source":null},{"employee_code":"EMP-0035","full_name":"Rony M.R","designation":"Driver","designation_source":null},{"employee_code":"EMP-0036","full_name":"Elizabeth Riya M.J","designation":"Accounts Assistant","designation_source":null},{"employee_code":"EMP-0037","full_name":"Soleman Kisku","designation":"Helper","designation_source":null},{"employee_code":"EMP-0038","full_name":"Harikumar K.S","designation":"Helper","designation_source":null},{"employee_code":"EMP-0039","full_name":"Retheesh M.S","designation":"Driver","designation_source":null},{"employee_code":"EMP-0040","full_name":"Sonat Antony","designation":"Helper","designation_source":null},{"employee_code":"EMP-0041","full_name":"Rakesh K.R","designation":"Helper","designation_source":null},{"employee_code":"EMP-0042","full_name":"Raphael Spartax","designation":"Helper","designation_source":null},{"employee_code":"EMP-0043","full_name":"Shins Joseph","designation":"Helper","designation_source":null},{"employee_code":"EMP-0044","full_name":"Shyme T.J","designation":"Accountant","designation_source":null},{"employee_code":"EMP-0045","full_name":"Bipul Murmu","designation":"Helper","designation_source":null}]'::jsonb) as import_result
  from guard
)
select
  (select auth_uid from auth_check) as auth_uid,
  (select can_manage from auth_check) as can_manage,
  import_result
from imported;
