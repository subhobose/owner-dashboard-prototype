-- 1) Free-inspection codes work once per owner account only. The once-per-place limit (and the
--    same-KMC-number match) is gone. A code still works only on the owner's first inspection, and a
--    free visit is still set up only once the place's papers are approved.
-- 2) "Get this fixed by mamaBARI": on a published report, the owner can ask us to fix anything marked
--    to watch or to fix. Each request is saved here and handled by hand on the admin's Fix requests
--    page (new, quoted, in progress, done). No prices or tradespeople yet.
-- Safe to run more than once.

drop index if exists public.bookings_one_free_per_place;

create or replace function public.offer_code_check(p_code text, p_owner uuid, p_property uuid, p_exclude uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c public.offer_codes; k text; used int;
begin
  k := upper(regexp_replace(coalesce(p_code, ''), '\s', '', 'g'));
  select * into c from public.offer_codes where code = k;
  if not found or not c.active then
    return jsonb_build_object('ok', false, 'error', 'That code doesn''t work. Check the spelling.');
  end if;
  if c.ends_on is not null and c.ends_on < (now() at time zone 'Asia/Kolkata')::date then
    return jsonb_build_object('ok', false, 'error', 'That code has ended.');
  end if;
  if c.max_uses is not null then
    select count(*) into used from public.bookings
     where offer_code = k and status <> 'cancelled' and (p_exclude is null or id <> p_exclude);
    if used >= c.max_uses then
      return jsonb_build_object('ok', false, 'error', 'That code has been used up.');
    end if;
  end if;
  -- Only bookings that went ahead count here: an unpaid one started earlier doesn't block the code.
  if exists (select 1 from public.bookings where owner_id = p_owner and service_id = 'inspection'
             and status in ('paid', 'scheduled', 'visited', 'report_ready')
             and (p_exclude is null or id <> p_exclude)) then
    return jsonb_build_object('ok', false, 'error', 'This code is for your first inspection only.');
  end if;
  if exists (select 1 from public.bookings where owner_id = p_owner and free_offer and status <> 'cancelled'
             and (p_exclude is null or id <> p_exclude)) then
    return jsonb_build_object('ok', false, 'error', 'You''ve already had your free first inspection.');
  end if;
  return jsonb_build_object('ok', true, 'code', k, 'ends_on', c.ends_on);
end $$;
revoke execute on function public.offer_code_check(text, uuid, uuid, uuid) from public, anon, authenticated;
grant  execute on function public.offer_code_check(text, uuid, uuid, uuid) to service_role;

-- ---------- Fix requests ----------
create table if not exists public.fix_requests (
  id          uuid primary key default gen_random_uuid(),
  booking_id  uuid not null references public.bookings (id) on delete cascade,
  property_id uuid not null references public.properties (id) on delete cascade,
  owner_id    uuid not null references public.profiles (id) on delete cascade,
  item_no     int  not null check (item_no between 0 and 199),     -- its place in the report's findings
  item_level  text not null check (item_level in ('watch', 'bad')),
  item_text   text not null check (char_length(item_text) <= 500), -- copied from the report when asked
  note        text check (note is null or char_length(note) <= 1000),
  timing      text not null default 'flexible' check (timing in ('soon', 'month', 'flexible')),
  status      text not null default 'new' check (status in ('new', 'quoted', 'in_progress', 'done')),
  admin_note  text check (admin_note is null or char_length(admin_note) <= 1000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (booking_id, item_no)
);
create index if not exists fix_requests_status on public.fix_requests (status, created_at);
alter table public.fix_requests enable row level security;
drop policy if exists "owner or admin reads fix requests" on public.fix_requests;
create policy "owner or admin reads fix requests" on public.fix_requests for select to authenticated
  using (owner_id = auth.uid() or public.is_admin());
drop policy if exists "admin updates fix requests" on public.fix_requests;
create policy "admin updates fix requests" on public.fix_requests for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
revoke all on public.fix_requests from anon, authenticated;
grant select on public.fix_requests to authenticated;
grant update (status, admin_note) on public.fix_requests to authenticated;

create or replace function public.fix_requests_touch() returns trigger
language plpgsql set search_path = public as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists fix_requests_touch on public.fix_requests;
create trigger fix_requests_touch before update on public.fix_requests
  for each row execute function public.fix_requests_touch();

-- Owner: ask us to fix one item of a published report. The item's words come from the report itself.
create or replace function public.request_fix(p_booking uuid, p_item int, p_note text, p_timing text)
returns uuid language plpgsql security definer set search_path = public as $$
declare b public.bookings; r public.reports; f jsonb; new_id uuid;
        note text := nullif(trim(coalesce(p_note, '')), '');
begin
  select * into b from public.bookings where id = p_booking and owner_id = auth.uid();
  if not found then raise exception 'Booking not found' using errcode = 'P0002'; end if;
  select * into r from public.reports where booking_id = b.id;
  if not found or r.published_at is null or b.status <> 'report_ready' then
    raise exception 'The report isn''t ready yet' using errcode = '22023';
  end if;
  f := case when jsonb_typeof(r.findings) = 'array' and p_item between 0 and 199 then r.findings -> p_item end;
  if f is null or coalesce(f ->> 's', '') not in ('watch', 'bad') or nullif(trim(coalesce(f ->> 't', '')), '') is null then
    raise exception 'Pick something marked to watch or to fix' using errcode = '22023';
  end if;
  if coalesce(p_timing, '') not in ('soon', 'month', 'flexible') then
    raise exception 'Say when you''d like it done' using errcode = '22023';
  end if;
  insert into public.fix_requests (booking_id, property_id, owner_id, item_no, item_level, item_text, note, timing)
  values (b.id, b.property_id, b.owner_id, p_item, f ->> 's', left(trim(f ->> 't'), 500), left(note, 1000), p_timing)
  on conflict (booking_id, item_no) do nothing
  returning id into new_id;
  if new_id is null then raise exception 'You''ve already asked us about this one' using errcode = '22023'; end if;
  return new_id;
end $$;
revoke execute on function public.request_fix(uuid, int, text, text) from public, anon;
grant  execute on function public.request_fix(uuid, int, text, text) to authenticated;
revoke execute on function public.fix_requests_touch() from public, anon, authenticated;

notify pgrst, 'reload schema';
