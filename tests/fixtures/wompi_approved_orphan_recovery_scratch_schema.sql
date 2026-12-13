create schema if not exists extensions;
create schema if not exists auth;
create extension if not exists pgcrypto with schema extensions;

do $create_role$
begin
  create role anon;
exception when duplicate_object then null;
end;
$create_role$;
do $create_role$
begin
  create role authenticated;
exception when duplicate_object then null;
end;
$create_role$;
do $create_role$
begin
  create role service_role;
exception when duplicate_object then null;
end;
$create_role$;

create or replace function auth.role()
returns text language sql stable
as $$ select current_setting('request.jwt.claim.role', true) $$;

create or replace function public._storefront_coupon_normalized_phone(p_phone text)
returns text language sql immutable
as $$ select right(regexp_replace(coalesce(p_phone,''),'[^0-9]','','g'),10) $$;

create table public.store_settings(id smallint primary key, admin_user_id uuid);
create table public.products(
  id uuid primary key, code text not null, name text not null, category text not null,
  sale_price numeric not null, quantity integer not null
);
create table public.storefront_wompi_payment_attempts(
  attempt_reference text primary key, wompi_reference text not null, order_reference text not null,
  checkout_request_id uuid not null, transaction_id text, status text not null,
  environment text not null, currency text not null, amount_in_cents bigint not null,
  verified_at timestamptz, manual_disposition text, cart_hash text not null,
  customer_phone_hash text not null, created_at timestamptz not null
);
create table public.storefront_wompi_checkout_requests(
  request_id uuid primary key, reference text not null, state text not null,
  attempt_reference text not null, order_created_by_request boolean not null,
  amount_in_cents bigint not null, cart_hash text not null, customer_phone_hash text not null,
  created_at timestamptz not null, expires_at timestamptz not null
);
create table public.storefront_wompi_checkout_locks(
  reference text primary key, checkout_request_id uuid not null, status text not null,
  transaction_id text, reconciliation_required boolean not null,
  customer_phone_hash text not null, cart_hash text not null
);
create table public.inventory_reservations(
  id uuid primary key default gen_random_uuid(), product_id uuid not null, quantity integer not null,
  color text, size text, reference text not null, status text not null,
  created_at timestamptz not null, expires_at timestamptz not null
);
create table public.orders(
  id uuid primary key default gen_random_uuid(), reference text unique not null,
  customer_name text not null, phone text not null, city text not null, address text not null,
  neighborhood text not null, items jsonb not null, subtotal bigint not null, shipping bigint not null,
  total bigint not null, payment_method text not null, payment_status text not null,
  transaction_id text unique, order_status text not null, coupon_id uuid, coupon_code text,
  coupon_discount_total bigint not null, wompi_reconciliation_required boolean not null,
  coupon_reconciliation_required boolean not null, created_at timestamptz not null, updated_at timestamptz not null
);
create table public.web_orders(client_reference text, inventory_reference text);
create table public.storefront_coupon_redemptions(reference text);
create table public.sirevya_wompi_inventory_reconciliation(
  transaction_id text not null, reference text not null, amount_in_cents bigint not null,
  currency text not null, verified_wompi_status text not null, reconciliation_status text not null,
  details jsonb, first_seen_at timestamptz not null, last_seen_at timestamptz not null,
  resolved_at timestamptz
);
create table public.storefront_wompi_orphan_recovery_audit(
  transaction_id text primary key, order_reference text unique not null,
  attempt_reference text unique not null, checkout_request_id uuid unique not null,
  admin_user_id uuid not null, recovered_at timestamptz not null,
  reservation_was_already_converted boolean not null
);

insert into public.store_settings values (1,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
insert into public.products values (
  'a4ab0f59-493b-4937-a34d-9242fbc6f8c4','COR-038','Corset','CORSET',2000,2
);

insert into public.storefront_wompi_payment_attempts values (
  'SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA',
  'SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA',
  'JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9',
  '15f439d0-a737-4b0d-97db-43c3e20538c1',
  '1538717-1794948766-44060','APPROVED','prod','COP',200000,
  '2026-11-17 20:53:15.604968+00',null,
  '00ff5f9d4ec5c6945b93a3d28de09b321b1a852e865a760c65ba602a6e17324a',
  encode(extensions.digest('3001234567','sha256'),'hex'),
  '2026-11-17 20:48:52.734565+00'
);

insert into public.storefront_wompi_checkout_requests values (
  '15f439d0-a737-4b0d-97db-43c3e20538c1',
  'JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9','published',
  'SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA',true,200000,
  '00ff5f9d4ec5c6945b93a3d28de09b321b1a852e865a760c65ba602a6e17324a',
  encode(extensions.digest('3001234567','sha256'),'hex'),
  '2026-11-17 20:48:50.334722+00','2026-11-17 20:58:51.841+00'
);

insert into public.storefront_wompi_checkout_locks values (
  'JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9',
  '15f439d0-a737-4b0d-97db-43c3e20538c1','completed',
  '1538717-1794948766-44060',false,
  encode(extensions.digest('3001234567','sha256'),'hex'),
  '00ff5f9d4ec5c6945b93a3d28de09b321b1a852e865a760c65ba602a6e17324a'
);

insert into public.inventory_reservations(
  id,product_id,quantity,color,size,reference,status,created_at,expires_at
) values (
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  'a4ab0f59-493b-4937-a34d-9242fbc6f8c4',1,'','',
  'JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9','CONVERTED',
  '2026-11-17 20:48:51.841184+00','2026-11-17 23:10:49.043736+00'
);

insert into public.sirevya_wompi_inventory_reconciliation values (
  '1538717-1794948766-44060','JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9',
  200000,'COP','APPROVED','RESOLVED',
  '{"link_conflict":false,"transaction_linked":false}'::jsonb,
  '2026-11-17 20:53:17.276891+00','2026-11-17 23:00:49.043736+00',
  '2026-11-17 23:00:49.043736+00'
);
