-- Elder care app: database setup for Supabase.
-- Run once in the Supabase SQL editor (SQL Editor > New query > paste > Run).

-- 1. Tables ---------------------------------------------------------------

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text,
  role text not null default 'family' check (role in ('family','nurse','coordinator')),
  created_at timestamptz not null default now()
);

create table if not exists public.clients (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  full_name text not null,
  area text,
  plan text not null default 'Basic' check (plan in ('Basic','Plus')),
  start_date date,
  conditions text,
  medicines text,
  consent_signed boolean not null default false,
  consent_date date,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Family members are linked by email, so a family can be added before they sign up.
create table if not exists public.client_family (
  client_id uuid not null references public.clients(id) on delete cascade,
  email text not null,
  relation text,
  primary key (client_id, email)
);

create table if not exists public.visits (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  visit_date date not null default current_date,
  nurse_id uuid references auth.users(id) default auth.uid(),
  nurse_name text,
  sys numeric, dia numeric, pulse numeric, sugar numeric,
  spo2 numeric, weight numeric, temp numeric,
  meds_taken boolean,
  refill_needed boolean,
  mood text check (mood in ('Good','Fair','Poor')),
  appetite text check (appetite in ('Good','Fair','Poor')),
  sleep text check (sleep in ('Good','Fair','Poor')),
  mobility text check (mobility in ('Good','Fair','Poor')),
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists public.alert_limits (
  measure text primary key check (measure in ('sys','dia','pulse','sugar','spo2','temp')),
  label text not null,
  alert_at_or_above numeric,
  alert_below numeric
);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  month date not null,              -- first day of the month paid for
  amount_due numeric not null,
  amount_paid numeric not null default 0,
  date_paid date,
  method text,
  created_at timestamptz not null default now()
);

create table if not exists public.plan_prices (
  plan text primary key check (plan in ('Basic','Plus')),
  price_ghs numeric not null
);

-- Starting values from the 19 Dec 2026 costing. Agree the limits with the nurse lead.
insert into public.alert_limits values
  ('sys','Systolic (mmHg)',180,90),
  ('dia','Diastolic (mmHg)',110,null),
  ('pulse','Pulse (bpm)',120,50),
  ('sugar','Blood sugar (mmol/L)',15,4),
  ('spo2','Oxygen (%)',null,92),
  ('temp','Temperature (°C)',38,35)
on conflict (measure) do nothing;

insert into public.plan_prices values ('Basic',600),('Plus',1200)
on conflict (plan) do nothing;

-- 2. Helper functions -------------------------------------------------------

create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid()
$$;

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() in ('nurse','coordinator'), false)
$$;

create or replace function public.is_coordinator() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() = 'coordinator', false)
$$;

create or replace function public.is_family_of(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.client_family f
    where f.client_id = cid
      and lower(f.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  )
$$;

-- Every new sign-in gets a profile as 'family'. The coordinator promotes staff.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email) values (new.id, lower(new.email))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Stop anyone but the coordinator from changing a role, including their own.
create or replace function public.guard_role_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.role is distinct from old.role and auth.uid() is not null and not public.is_coordinator() then
    raise exception 'Only the coordinator can change roles';
  end if;
  return new;
end $$;

drop trigger if exists guard_role on public.profiles;
create trigger guard_role before update on public.profiles
  for each row execute function public.guard_role_change();

-- 3. Visit alerts (computed from the limits, never stored) --------------------

create or replace view public.visits_with_alerts with (security_invoker = true) as
select v.*,
  array_remove(array[
    case when v.sys is not null and ((l1.alert_at_or_above is not null and v.sys >= l1.alert_at_or_above) or (l1.alert_below is not null and v.sys < l1.alert_below)) then l1.label end,
    case when v.dia is not null and ((l2.alert_at_or_above is not null and v.dia >= l2.alert_at_or_above) or (l2.alert_below is not null and v.dia < l2.alert_below)) then l2.label end,
    case when v.pulse is not null and ((l3.alert_at_or_above is not null and v.pulse >= l3.alert_at_or_above) or (l3.alert_below is not null and v.pulse < l3.alert_below)) then l3.label end,
    case when v.sugar is not null and ((l4.alert_at_or_above is not null and v.sugar >= l4.alert_at_or_above) or (l4.alert_below is not null and v.sugar < l4.alert_below)) then l4.label end,
    case when v.spo2 is not null and ((l5.alert_at_or_above is not null and v.spo2 >= l5.alert_at_or_above) or (l5.alert_below is not null and v.spo2 < l5.alert_below)) then l5.label end,
    case when v.temp is not null and ((l6.alert_at_or_above is not null and v.temp >= l6.alert_at_or_above) or (l6.alert_below is not null and v.temp < l6.alert_below)) then l6.label end
  ], null) as alerts
from public.visits v
left join public.alert_limits l1 on l1.measure = 'sys'
left join public.alert_limits l2 on l2.measure = 'dia'
left join public.alert_limits l3 on l3.measure = 'pulse'
left join public.alert_limits l4 on l4.measure = 'sugar'
left join public.alert_limits l5 on l5.measure = 'spo2'
left join public.alert_limits l6 on l6.measure = 'temp';

-- 4. Row-level security: each family sees only its own parent -------------

alter table public.profiles      enable row level security;
alter table public.clients       enable row level security;
alter table public.client_family enable row level security;
alter table public.visits        enable row level security;
alter table public.alert_limits  enable row level security;
alter table public.payments      enable row level security;
alter table public.plan_prices   enable row level security;

drop policy if exists p_profiles_read on public.profiles;
create policy p_profiles_read on public.profiles for select
  using (id = auth.uid() or public.is_coordinator());
drop policy if exists p_profiles_update on public.profiles;
create policy p_profiles_update on public.profiles for update
  using (id = auth.uid() or public.is_coordinator());

drop policy if exists p_clients_read on public.clients;
create policy p_clients_read on public.clients for select
  using (public.is_staff() or public.is_family_of(id));
drop policy if exists p_clients_write on public.clients;
create policy p_clients_write on public.clients for all
  using (public.is_coordinator()) with check (public.is_coordinator());

drop policy if exists p_family_read on public.client_family;
create policy p_family_read on public.client_family for select
  using (public.is_staff() or lower(email) = lower(coalesce(auth.jwt() ->> 'email','')));
drop policy if exists p_family_write on public.client_family;
create policy p_family_write on public.client_family for all
  using (public.is_coordinator()) with check (public.is_coordinator());

drop policy if exists p_visits_read on public.visits;
create policy p_visits_read on public.visits for select
  using (public.is_staff() or public.is_family_of(client_id));
drop policy if exists p_visits_insert on public.visits;
create policy p_visits_insert on public.visits for insert
  with check (public.is_staff());
drop policy if exists p_visits_update on public.visits;
create policy p_visits_update on public.visits for update
  using (public.is_coordinator()) with check (public.is_coordinator());
drop policy if exists p_visits_delete on public.visits;
create policy p_visits_delete on public.visits for delete
  using (public.is_coordinator());

drop policy if exists p_limits_read on public.alert_limits;
create policy p_limits_read on public.alert_limits for select
  using (auth.uid() is not null);
drop policy if exists p_limits_write on public.alert_limits;
create policy p_limits_write on public.alert_limits for update
  using (public.is_coordinator()) with check (public.is_coordinator());

drop policy if exists p_prices_read on public.plan_prices;
create policy p_prices_read on public.plan_prices for select
  using (auth.uid() is not null);
drop policy if exists p_prices_write on public.plan_prices;
create policy p_prices_write on public.plan_prices for update
  using (public.is_coordinator()) with check (public.is_coordinator());

drop policy if exists p_payments_read on public.payments;
create policy p_payments_read on public.payments for select
  using (public.is_coordinator() or public.is_family_of(client_id));
drop policy if exists p_payments_write on public.payments;
create policy p_payments_write on public.payments for all
  using (public.is_coordinator()) with check (public.is_coordinator());

grant select on public.visits_with_alerts to authenticated;

-- 5. After your first sign-in, make yourself coordinator ------------------
-- Replace the email below with your own, then run this line on its own:
-- update public.profiles set role = 'coordinator' where email = lower('you@example.com');

-- 6. Lock down helper functions (added after Supabase's security check) ----
revoke execute on function public.my_role(), public.is_staff(), public.is_coordinator(), public.is_family_of(uuid), public.handle_new_user(), public.guard_role_change() from public, anon;
revoke execute on function public.handle_new_user(), public.guard_role_change() from authenticated;
grant execute on function public.my_role(), public.is_staff(), public.is_coordinator(), public.is_family_of(uuid) to authenticated;
