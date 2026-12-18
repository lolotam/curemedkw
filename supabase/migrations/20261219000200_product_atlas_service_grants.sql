-- Supabase default privileges already grant service_role access to new public tables.
revoke all privileges on table public.product_atlas_quotes, public.product_atlas_jobs from service_role;

grant select, insert on table public.product_atlas_quotes to service_role;
grant select, insert, update on table public.product_atlas_jobs to service_role;
