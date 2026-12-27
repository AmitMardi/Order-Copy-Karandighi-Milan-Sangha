-- Project display name: Order Copy Karandighi Milan Sangha
-- Apply to the intended Supabase project. No existing tables or data are dropped.
begin;

create table public.cif_orders (
  owner_id uuid not null references auth.users(id) on delete cascade,
  id text not null check (length(id) between 1 and 120),
  order_date date not null check (order_date >= date '1900-01-01'),
  fingerprint_hash text not null check (fingerprint_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now(),
  saved_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  purged_at timestamptz,
  primary key (owner_id, id),
  check (purged_at is null or deleted_at is not null)
);
comment on table public.cif_orders is 'Order headers for Order Copy Karandighi Milan Sangha. Bank details live in cif_order_rows. Purged headers are tombstones that prevent an offline device from recreating a deleted order.';

create table public.cif_order_rows (
  owner_id uuid not null,
  order_id text not null,
  position smallint not null check (position between 1 and 3),
  shg_name text not null check (length(btrim(shg_name)) between 1 and 500),
  bank_name text not null check (length(btrim(bank_name)) between 1 and 500),
  ifsc_code text not null check (ifsc_code ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),
  account_number text not null check (account_number ~ '^[0-9]{1,24}$'),
  amount numeric(11,2) not null check (amount > 0 and amount <= 999999999.99),
  primary key (owner_id, order_id, position),
  foreign key (owner_id, order_id) references public.cif_orders(owner_id, id) on delete cascade
);
comment on column public.cif_order_rows.account_number is 'Text preserves leading zeroes; never convert account numbers to a number.';

create unique index cif_orders_active_fingerprint_idx on public.cif_orders(owner_id, fingerprint_hash)
  where deleted_at is null and purged_at is null;
create index cif_orders_owner_saved_idx on public.cif_orders(owner_id, saved_at desc) where purged_at is null;
create index cif_orders_trash_idx on public.cif_orders(owner_id, deleted_at) where deleted_at is not null and purged_at is null;

alter table public.cif_orders enable row level security;
alter table public.cif_order_rows enable row level security;
revoke all on public.cif_orders, public.cif_order_rows from public, anon, authenticated;
grant select, insert, update, delete on public.cif_orders, public.cif_order_rows to authenticated;

create policy cif_orders_owner on public.cif_orders for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy cif_order_rows_owner on public.cif_order_rows for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

-- SECURITY INVOKER deliberately retains the caller's RLS restrictions.
-- Header + all SHG rows are committed together, never as a partly saved order.
create function public.cif_save_order(p_order jsonb)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  v_owner uuid := auth.uid();
  v_id text;
  v_rows jsonb;
  v_hash text;
  v_existing public.cif_orders;
  v_date date;
begin
  if v_owner is null then raise exception 'Sign in before saving an order.' using errcode = '42501'; end if;
  if jsonb_typeof(p_order->'rows') is distinct from 'array' then raise exception 'Order rows must be an array.'; end if;
  if jsonb_array_length(p_order->'rows') not between 1 and 3 then raise exception 'An order needs one to three SHGs.'; end if;
  v_date := (p_order->>'isoDate')::date;
  if v_date is null then raise exception 'Order date is required.'; end if;
  v_id := p_order->>'id';
  if v_id is null or length(v_id) not between 1 and 120 then raise exception 'Invalid order identifier.'; end if;

  select jsonb_agg(jsonb_build_object(
    'shgName', btrim(r->>'shgName'), 'bankName', btrim(r->>'bankName'),
    'ifscCode', upper(btrim(r->>'ifscCode')), 'acNo', btrim(r->>'acNo'),
    'amount', (r->>'amount')::numeric(11,2)
  ) order by ord) into v_rows from jsonb_array_elements(p_order->'rows') with ordinality as items(r, ord);
  v_hash := encode(sha256(convert_to(jsonb_build_object('date', v_date, 'rows', v_rows)::text, 'UTF8')), 'hex');

  -- Serialize saves by owner to make concurrent duplicate checks reliable.
  perform pg_advisory_xact_lock(hashtextextended(v_owner::text, 0));
  select * into v_existing from public.cif_orders where owner_id = v_owner and id = v_id for update;
  if found and v_existing.purged_at is not null then
    raise exception 'This order was permanently deleted on another device.';
  end if;
  if found and v_existing.deleted_at is not null then
    raise exception 'This order is in trash. Refresh your orders before editing.';
  end if;
  select id into v_id from public.cif_orders where owner_id = v_owner and fingerprint_hash = v_hash and deleted_at is null and purged_at is null;
  v_id := coalesce(v_id, p_order->>'id');

  insert into public.cif_orders(owner_id, id, order_date, fingerprint_hash)
    values(v_owner, v_id, v_date, v_hash)
    on conflict(owner_id,id) do update set order_date = excluded.order_date,
      fingerprint_hash = excluded.fingerprint_hash, saved_at = now(), updated_at = now();
  delete from public.cif_order_rows where owner_id = v_owner and order_id = v_id;
  insert into public.cif_order_rows(owner_id, order_id, position, shg_name, bank_name, ifsc_code, account_number, amount)
    select v_owner, v_id, ord::smallint, r->>'shgName', r->>'bankName', r->>'ifscCode', r->>'acNo', (r->>'amount')::numeric(11,2)
    from jsonb_array_elements(v_rows) with ordinality as items(r, ord);
  return v_id;
end;
$$;

create function public.cif_set_order_trash(p_id text, p_deleted boolean)
returns void language plpgsql security invoker set search_path = '' as $$
declare v_order public.cif_orders;
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text, 0));
  select * into v_order from public.cif_orders where owner_id = auth.uid() and id = p_id for update;
  if not found or v_order.purged_at is not null then raise exception 'Order is unavailable.'; end if;
  if not p_deleted and v_order.deleted_at < now() - interval '30 days' then raise exception 'The trash recovery period has expired.'; end if;
  update public.cif_orders set deleted_at = case when p_deleted then coalesce(deleted_at, now()) else null end,
    updated_at = now() where owner_id = auth.uid() and id = p_id;
end;
$$;

create function public.cif_purge_order(p_id text)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text, 0));
  if not exists(select 1 from public.cif_orders where owner_id = auth.uid() and id = p_id and deleted_at is not null) then
    raise exception 'Only an order in trash can be permanently deleted.';
  end if;
  delete from public.cif_order_rows where owner_id = auth.uid() and order_id = p_id;
  update public.cif_orders set purged_at = coalesce(purged_at, now()), updated_at = now()
    where owner_id = auth.uid() and id = p_id;
end;
$$;

revoke all on function public.cif_save_order(jsonb), public.cif_set_order_trash(text,boolean), public.cif_purge_order(text) from public, anon;
grant execute on function public.cif_save_order(jsonb), public.cif_set_order_trash(text,boolean), public.cif_purge_order(text) to authenticated;

commit;
