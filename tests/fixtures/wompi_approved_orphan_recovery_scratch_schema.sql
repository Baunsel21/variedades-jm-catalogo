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


-- Add the fields required by the separately audited, manual no-transaction path.
ALTER TABLE public.storefront_wompi_payment_attempts
  ADD COLUMN manual_verified_at timestamptz,
  ADD COLUMN terminal_at timestamptz,
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.storefront_wompi_checkout_requests
  ADD COLUMN published_at timestamptz,
  ADD COLUMN manual_verified_at timestamptz,
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.storefront_wompi_checkout_locks
  ADD COLUMN expires_at timestamptz,
  ADD COLUMN terminal_at timestamptz,
  ADD COLUMN checkout_claimed_at timestamptz,
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE public.storefront_wompi_recovery_audit (
  id uuid primary key default gen_random_uuid(),
  request_id uuid,
  order_reference text not null,
  attempt_reference text,
  admin_user_id uuid not null,
  action text not null,
  attestation_source text not null,
  created_at timestamptz not null default now()
);
CREATE UNIQUE INDEX storefront_wompi_recovery_audit_attempt_action_uidx
  ON public.storefront_wompi_recovery_audit(attempt_reference,action)
  WHERE attempt_reference IS NOT NULL;
CREATE TABLE public.storefront_wompi_webhook_inbox (
  event_key text primary key,
  transaction_id text not null,
  wompi_reference text not null,
  attempt_reference text,
  order_reference text,
  processing_state text not null
);

INSERT INTO public.products(id,code,name,category,sale_price,quantity) VALUES
 ('8e4d4a9d-1292-41f7-901e-c9d8275f87ce','OTR-063','Cinturilla','CINTURILLA',55000,2),
 ('893816df-5f62-4761-a273-23dd4e61e56e','OTR-067','Cinturilla','CINTURILLA',55000,5),
 ('8b5b63cb-6727-48f3-aded-da9c40c200a0','COR-029','Corset','CORSET',60000,1);

INSERT INTO public.storefront_wompi_payment_attempts(
 attempt_reference,wompi_reference,order_reference,checkout_request_id,transaction_id,status,
 environment,currency,amount_in_cents,verified_at,manual_disposition,cart_hash,customer_phone_hash,created_at
) VALUES
 ('SW-2814CA5CEB514C24A2183669A515BC69','SW-2814CA5CEB514C24A2183669A515BC69','JMRES-070CD4EF-E92E-4816-BF31-A24D9B57AF70','8ec54c73-5568-4f35-9e2b-4bc0c041974d',null,'INITIATED','prod','COP',200000,null,null,'00ff5f9d4ec5c6945b93a3d28de09b321b1a852e865a760c65ba602a6e17324a','c7a58fe2677cdcba3c253ddb3fb03da8b06b1fbf6d724fcb99c3eebb33fca8b4','2026-11-16 00:33:22.862239+00'),
 ('SW-0960DB1AA8E248C69CA3679143862038','SW-0960DB1AA8E248C69CA3679143862038','JMRES-5EADC2C4-9BF3-402C-B164-C9AA80157FB3','2d55b6e4-ceb0-4bbf-8efb-fae874543932',null,'INITIATED','prod','COP',5500000,null,null,'9562f451b4800d0135ad28724f47494e00116c3566b27c2d159094bde1e2c41a','c7a58fe2677cdcba3c253ddb3fb03da8b06b1fbf6d724fcb99c3eebb33fca8b4','2026-11-16 00:44:07.483412+00'),
 ('SW-135C8EE785944B7DA5EC5F0B09957F0B','SW-135C8EE785944B7DA5EC5F0B09957F0B','JMRES-9C8C1648-A2EA-427E-977A-32295075A461','29297427-2457-406d-b207-f8a5853c4779',null,'INITIATED','prod','COP',5500000,null,null,'2e051aca5585adfc65932228f01416c811ec335be866ac7aa68f5077cbd953b2','c7a58fe2677cdcba3c253ddb3fb03da8b06b1fbf6d724fcb99c3eebb33fca8b4','2026-11-17 23:58:54.938263+00'),
 ('SW-043E6288A49F411BAC088155FFF47A7D','SW-043E6288A49F411BAC088155FFF47A7D','JMRES-57393B08-02A2-4A88-AC5D-167B958B5EAE','46b867af-f679-44cc-b8e7-782121a12676',null,'INITIATED','prod','COP',6000000,null,null,'446315287c4543aa746f814dfa88cc5fe6470c832572ef58d5ca72d1cb6ddc76','c7a58fe2677cdcba3c253ddb3fb03da8b06b1fbf6d724fcb99c3eebb33fca8b4','2026-11-18 00:03:16.755235+00');

INSERT INTO public.storefront_wompi_checkout_requests(
 request_id,reference,state,attempt_reference,order_created_by_request,amount_in_cents,cart_hash,
 customer_phone_hash,created_at,expires_at,published_at
) VALUES
 ('8ec54c73-5568-4f35-9e2b-4bc0c041974d','JMRES-070CD4EF-E92E-4816-BF31-A24D9B57AF70','published','SW-2814CA5CEB514C24A2183669A515BC69',true,200000,'00ff5f9d4ec5c6945b93a3d28de09b321b1a852e865a760c65ba602a6e17324a','c7a58fe2677cdcba3c253ddb3fb03da8b06b1fbf6d724fcb99c3eebb33fca8b4','2026-11-16 00:33:21+00','2026-11-16 00:43:22.056+00','2026-11-16 00:33:23+00'),
 ('2d55b6e4-ceb0-4bbf-8efb-fae874543932','JMRES-5EADC2C4-9BF3-402C-B164-C9AA80157FB3','published','SW-0960DB1AA8E248C69CA3679143862038',true,5500000,'9562f451b4800d0135ad28724f47494e00116c3566b27c2d159094bde1e2c41a','c7a58fe2677cdcba3c253ddb3fb03da8b06b1fbf6d724fcb99c3eebb33fca8b4','2026-11-16 00:44:06+00','2026-11-16 00:54:06.757+00','2026-11-16 00:44:07+00'),
 ('29297427-2457-406d-b207-f8a5853c4779','JMRES-9C8C1648-A2EA-427E-977A-32295075A461','published','SW-135C8EE785944B7DA5EC5F0B09957F0B',true,5500000,'2e051aca5585adfc65932228f01416c811ec335be866ac7aa68f5077cbd953b2','c7a58fe2677cdcba3c253ddb3fb03da8b06b1fbf6d724fcb99c3eebb33fca8b4','2026-11-17 23:58:53+00','2026-11-18 00:08:54.001+00','2026-11-17 23:58:55+00'),
 ('46b867af-f679-44cc-b8e7-782121a12676','JMRES-57393B08-02A2-4A88-AC5D-167B958B5EAE','published','SW-043E6288A49F411BAC088155FFF47A7D',true,6000000,'446315287c4543aa746f814dfa88cc5fe6470c832572ef58d5ca72d1cb6ddc76','c7a58fe2677cdcba3c253ddb3fb03da8b06b1fbf6d724fcb99c3eebb33fca8b4','2026-11-18 00:03:15+00','2026-11-18 00:13:15.686+00','2026-11-18 00:03:17+00');

INSERT INTO public.storefront_wompi_checkout_locks(
 reference,checkout_request_id,status,transaction_id,reconciliation_required,
 customer_phone_hash,cart_hash,expires_at
) VALUES
 ('JMRES-070CD4EF-E92E-4816-BF31-A24D9B57AF70','8ec54c73-5568-4f35-9e2b-4bc0c041974d','expired',null,false,'c7a58fe2677cdcba3c253ddb3fb03da8b06b1fbf6d724fcb99c3eebb33fca8b4','00ff5f9d4ec5c6945b93a3d28de09b321b1a852e865a760c65ba602a6e17324a','2026-11-16 00:43:21+00'),
 ('JMRES-5EADC2C4-9BF3-402C-B164-C9AA80157FB3','2d55b6e4-ceb0-4bbf-8efb-fae874543932','active',null,false,'c7a58fe2677cdcba3c253ddb3fb03da8b06b1fbf6d724fcb99c3eebb33fca8b4','9562f451b4800d0135ad28724f47494e00116c3566b27c2d159094bde1e2c41a','2026-11-16 00:54:06+00'),
 ('JMRES-9C8C1648-A2EA-427E-977A-32295075A461','29297427-2457-406d-b207-f8a5853c4779','active',null,false,'c7a58fe2677cdcba3c253ddb3fb03da8b06b1fbf6d724fcb99c3eebb33fca8b4','2e051aca5585adfc65932228f01416c811ec335be866ac7aa68f5077cbd953b2','2026-11-18 00:08:53+00'),
 ('JMRES-57393B08-02A2-4A88-AC5D-167B958B5EAE','46b867af-f679-44cc-b8e7-782121a12676','active',null,false,'c7a58fe2677cdcba3c253ddb3fb03da8b06b1fbf6d724fcb99c3eebb33fca8b4','446315287c4543aa746f814dfa88cc5fe6470c832572ef58d5ca72d1cb6ddc76','2026-11-18 00:13:15+00');

INSERT INTO public.inventory_reservations(product_id,quantity,color,size,reference,status,created_at,expires_at) VALUES
 ('a4ab0f59-493b-4937-a34d-9242fbc6f8c4',1,'','', 'JMRES-070CD4EF-E92E-4816-BF31-A24D9B57AF70','EXPIRED','2026-11-16 00:33:22.056723+00','2026-11-16 00:43:22.056723+00'),
 ('8e4d4a9d-1292-41f7-901e-c9d8275f87ce',1,'Blanco','M','JMRES-5EADC2C4-9BF3-402C-B164-C9AA80157FB3','EXPIRED','2026-11-16 00:44:06.757891+00','2026-11-16 00:54:06.757891+00'),
 ('893816df-5f62-4761-a273-23dd4e61e56e',1,'Negro','M','JMRES-9C8C1648-A2EA-427E-977A-32295075A461','EXPIRED','2026-11-17 23:58:54.001010+00','2026-11-18 00:08:54.001010+00'),
 ('8b5b63cb-6727-48f3-aded-da9c40c200a0',1,'Rojo','M','JMRES-57393B08-02A2-4A88-AC5D-167B958B5EAE','EXPIRED','2026-11-18 00:03:15.686297+00','2026-11-18 00:13:15.686297+00');
