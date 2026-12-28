-- Emails to the admins about every step owners and sakhas take (28 Dec 2026).
-- Each step queues an "admin_alert" message; the sender emails it from the storage Google
-- account to every admin's address. Admins can turn them off on the Setup page.

alter table public.notifications add column if not exists subject text;
alter table public.notifications add column if not exists body text;
alter table public.notifications add column if not exists link text;   -- a dashboard address after the #, e.g. admin/MB-1234
do $$ declare c text;
begin
  for c in select conname from pg_constraint where conrelid = 'public.notifications'::regclass and contype = 'c'
           and pg_get_constraintdef(oid) like '%kind%' loop
    execute format('alter table public.notifications drop constraint %I', c);
  end loop;
end $$;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('booking_paid', 'visit_set', 'visit_assigned', 'video_ready', 'report_ready', 'repair_quote', 'admin_alert'));

alter table public.pricing_settings add column if not exists admin_alerts boolean not null default true;

-- A time in India, like "28 Dec, 2:05 pm".
create or replace function public.ist(t timestamptz) returns text
language sql stable as $$
  select trim(to_char(t at time zone 'Asia/Kolkata', 'FMDD Mon, FMHH12:MI ')) || lower(to_char(t at time zone 'Asia/Kolkata', 'am'))
$$;

create or replace function public.admin_alert(p_key text, p_subject text, p_body text, p_link text default null, p_booking uuid default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not coalesce((select admin_alerts from public.pricing_settings where id = 1), true) then return; end if;
  insert into public.notifications (kind, booking_id, dedupe_key, subject, body, link)
  values ('admin_alert', p_booking, 'admin:' || p_key, left(p_subject, 200), left(p_body, 4000), p_link)
  on conflict (dedupe_key) do nothing;
exception when others then
  raise warning 'admin_alert: %', sqlerrm;   -- never block the step itself
end $$;
revoke execute on function public.admin_alert(text, text, text, text, uuid) from public, anon, authenticated;

-- Who and where, for the email's lines.
create or replace function public.alert_owner(p_owner uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(nullif(trim(full_name), '') || ' (' || email || ')', email, 'An owner') from public.profiles where id = p_owner
$$;
create or replace function public.alert_place(p_place uuid) returns text
language sql stable security definer set search_path = public as $$
  select label || coalesce(', ' || nullif(concat_ws(', ', nullif(locality, ''), nullif(city, ''), nullif(pincode, '')), ''), '')
  from public.properties where id = p_place
$$;
create or replace function public.alert_rupees(p int) returns text
language sql immutable as $$ select '₹' || to_char(coalesce(p, 0) / 100.0, 'FM99,99,99,990') $$;
revoke execute on function public.alert_owner(uuid) from public, anon, authenticated;
revoke execute on function public.alert_place(uuid) from public, anon, authenticated;

-- ---------- Sign-ups ----------
create or replace function public.alerts_profiles() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.admin_alert('signup:' || new.id, 'New sign-up: ' || coalesce(nullif(trim(new.full_name), ''), new.email, 'someone'),
    concat_ws(E'\n', 'Name: ' || coalesce(nullif(trim(new.full_name), ''), 'not given'), 'Email: ' || coalesce(new.email, 'not given'),
      'Signed up ' || public.ist(new.created_at) || ' IST.'), 'admin');
  return null;
end $$;
drop trigger if exists alerts_profiles on public.profiles;
create trigger alerts_profiles after insert on public.profiles for each row execute function public.alerts_profiles();

-- ---------- Places and their papers ----------
create or replace function public.alerts_properties() returns trigger
language plpgsql security definer set search_path = public as $$
declare st text[] := array['none', 'uploaded', 'free_ok', 'verified', 'rejected', 'declined'];
        nm text[] := array['Papers not sent', 'Papers sent', 'OK for free visit', 'Fully verified', 'Needs more', 'Declined'];
begin
  if tg_op = 'INSERT' then
    perform public.admin_alert('place:' || new.id, 'New place added: ' || new.label,
      concat_ws(E'\n', 'Owner: ' || public.alert_owner(new.owner_id), 'Place: ' || public.alert_place(new.id),
        new.bedrooms || ' BHK ' || new.kind || ', ' || new.carpet_sqft || ' sq ft',
        case when new.papers_sent_at is not null then 'Papers sent with it.' else 'Papers not sent yet.' end),
      'admin/place/' || new.id);
    return null;
  end if;
  if new.papers_sent_at is distinct from old.papers_sent_at and new.papers_sent_at is not null then
    perform public.admin_alert('papers:' || new.id || ':' || extract(epoch from new.papers_sent_at), 'Papers sent: ' || new.label,
      concat_ws(E'\n', 'Owner: ' || public.alert_owner(new.owner_id), 'Place: ' || public.alert_place(new.id),
        case when new.assessment_no is null and new.holding_no is null then 'They sent the tax bill without typing its number: add it from the bill.' end,
        'Check them on the place''s page.'), 'admin/place/' || new.id);
  elsif new.ownership_status is distinct from old.ownership_status then
    perform public.admin_alert('placest:' || new.id || ':' || new.ownership_status || ':' || extract(epoch from now()),
      new.label || ': ' || coalesce(nm[array_position(st, new.ownership_status)], new.ownership_status),
      concat_ws(E'\n', 'Owner: ' || public.alert_owner(new.owner_id),
        'Was: ' || coalesce(nm[array_position(st, old.ownership_status)], old.ownership_status),
        'Note to the owner: ' || nullif(trim(new.ownership_note), '')), 'admin/place/' || new.id);
  end if;
  return null;
end $$;
drop trigger if exists alerts_properties on public.properties;
create trigger alerts_properties after insert or update on public.properties for each row execute function public.alerts_properties();

-- ---------- Bookings, from booking to report ----------
create or replace function public.alerts_bookings() returns trigger
language plpgsql security definer set search_path = public as $$
declare head text; slot text; sakha text;
begin
  head := new.ref || ', ' || coalesce(public.alert_place(new.property_id), 'a place');
  slot := coalesce(public.ist(new.visit_at) || ' IST', to_char(new.visit_date, 'FMDD Mon') || ', ' || new.time_slot || ' IST');
  if tg_op = 'INSERT' then
    perform public.admin_alert('booking:' || new.id, 'New booking ' || new.ref,
      concat_ws(E'\n', 'Owner: ' || public.alert_owner(new.owner_id), 'Place: ' || public.alert_place(new.property_id),
        'Asked for: ' || slot,
        case when new.free_offer then 'Free' || coalesce(' with code ' || new.offer_code, ' (launch offer)')
             else public.alert_rupees(new.amount_paise) || case when new.status = 'awaiting_payment' then ', not paid yet' else ', paid' end end),
      'admin/' || new.ref, new.id);
    return null;
  end if;
  if new.status is distinct from old.status then
    perform public.admin_alert('bkst:' || new.id || ':' || new.status, case new.status
        when 'paid' then 'Payment received for ' || new.ref
        when 'scheduled' then 'Visit confirmed: ' || new.ref
        when 'visited' then 'Visit done: ' || new.ref
        when 'report_ready' then 'Summary published to the owner: ' || new.ref
        when 'cancelled' then 'Booking cancelled: ' || new.ref
        else new.ref || ' is now ' || new.status end,
      concat_ws(E'\n', head, 'Owner: ' || public.alert_owner(new.owner_id),
        case when new.status = 'paid' and not new.free_offer then 'Amount: ' || public.alert_rupees(new.amount_paise) || coalesce(', Razorpay ' || new.razorpay_payment_id, '') end,
        case when new.status = 'scheduled' then 'Time: ' || slot end,
        case when new.status = 'paid' then 'Next: set the time and the sakha.' when new.status = 'visited' then 'Next: watch the video and publish the summary.' end),
      'admin/' || new.ref, new.id);
  end if;
  if new.inspector_id is not null and new.status in ('paid', 'scheduled') and (old.inspector_id is distinct from new.inspector_id
      or old.visit_at is distinct from new.visit_at or old.visit_date is distinct from new.visit_date or old.time_slot is distinct from new.time_slot) then
    select name into sakha from public.inspectors where id = new.inspector_id;
    perform public.admin_alert('bkset:' || new.id || ':' || new.inspector_id || ':' || slot, 'Sakha ' || coalesce(sakha, '') || ' set for ' || new.ref,
      concat_ws(E'\n', head, 'Time: ' || slot, 'The owner and the sakha are told.'), 'admin/' || new.ref, new.id);
  end if;
  if new.door_verified_at is not null and old.door_verified_at is null then
    perform public.admin_alert('door:' || new.id, 'Sakha checked in at the door: ' || new.ref,
      concat_ws(E'\n', head, 'At ' || public.ist(new.door_verified_at) || ' IST. Recording is unlocked.'), 'admin/' || new.ref, new.id);
  end if;
  if new.redo_requested_at is not null and old.redo_requested_at is null then
    perform public.admin_alert('redo:' || new.id, 'Owner asked for a free redo: ' || new.ref,
      concat_ws(E'\n', head, 'Owner: ' || public.alert_owner(new.owner_id)), 'admin/' || new.ref, new.id);
  end if;
  return null;
end $$;
drop trigger if exists alerts_bookings on public.bookings;
create trigger alerts_bookings after insert or update on public.bookings for each row execute function public.alerts_bookings();

-- ---------- Recordings ----------
create or replace function public.alerts_videos() returns trigger
language plpgsql security definer set search_path = public as $$
declare b public.bookings;
begin
  select * into b from public.bookings where id = new.booking_id;
  if b.id is null then return null; end if;
  if tg_op = 'INSERT' and new.status = 'discarded' then
    perform public.admin_alert('vdel:' || new.id, 'Sakha deleted a recording to record again: ' || b.ref,
      concat_ws(E'\n', b.ref || ', ' || coalesce(public.alert_place(b.property_id), ''), 'Length: ' || coalesce(round(new.duration_s / 60.0) || ' min', 'not known'), 'Nothing of it was sent.'),
      'admin/' || b.ref, b.id);
  elsif tg_op = 'INSERT' then
    perform public.admin_alert('vstart:' || new.id, 'Recording started: ' || b.ref,
      b.ref || ', ' || coalesce(public.alert_place(b.property_id), ''), 'admin/' || b.ref, b.id);
  elsif new.status = 'ready' and old.status is distinct from 'ready' then
    perform public.admin_alert('vready:' || new.id, 'Walkthrough video in: ' || b.ref,
      concat_ws(E'\n', b.ref || ', ' || coalesce(public.alert_place(b.property_id), ''), 'Length: ' || coalesce(round(new.duration_s / 60.0) || ' min', 'not known'),
        'Next: watch it and publish the summary.'), 'admin/' || b.ref, b.id);
  end if;
  return null;
end $$;
drop trigger if exists alerts_videos on public.visit_videos;
create trigger alerts_videos after insert or update of status on public.visit_videos for each row execute function public.alerts_videos();

-- ---------- Owners' feedback, fixes and quotes ----------
create or replace function public.alerts_feedback() returns trigger
language plpgsql security definer set search_path = public as $$
declare b public.bookings; sakha text;
begin
  if new.stars is null then return null; end if;
  select * into b from public.bookings where id = new.booking_id;
  select name into sakha from public.inspectors where id = new.inspector_id;
  perform public.admin_alert('fb:' || new.booking_id || ':' || extract(epoch from new.updated_at), 'Owner rated ' || coalesce(sakha, 'their sakha') || ' ' || new.stars || ' of 5',
    concat_ws(E'\n', coalesce(b.ref, ''), 'Owner: ' || public.alert_owner(new.owner_id),
      'Went well: ' || nullif(array_to_string(new.liked, ', '), ''), 'Note: ' || new.comment), 'admin/inspectors', new.booking_id);
  return null;
end $$;
drop trigger if exists alerts_feedback on public.sakha_feedback;
create trigger alerts_feedback after insert or update on public.sakha_feedback for each row execute function public.alerts_feedback();

create or replace function public.alerts_fixes() returns trigger
language plpgsql security definer set search_path = public as $$
declare b public.bookings;
begin
  select * into b from public.bookings where id = new.booking_id;
  perform public.admin_alert('fix:' || new.booking_id || ':' || new.item_no, 'Owner wants this fixed: ' || left(new.item_text, 80),
    concat_ws(E'\n', coalesce(b.ref, '') || ', ' || coalesce(public.alert_place(new.property_id), ''), 'Owner: ' || public.alert_owner(new.owner_id),
      'Item: ' || new.item_text, 'Who usually fixes it: ' || new.trade), 'admin/repairs', new.booking_id);
  return null;
end $$;
drop trigger if exists alerts_fixes on public.repair_interest;
create trigger alerts_fixes after insert on public.repair_interest for each row execute function public.alerts_fixes();

create or replace function public.alerts_quotes() returns trigger
language plpgsql security definer set search_path = public as $$
declare b public.bookings;
begin
  select * into b from public.bookings where id = new.booking_id;
  perform public.admin_alert('quote:' || new.id, 'Repair quote request from an owner: ' || coalesce(b.ref, ''),
    concat_ws(E'\n', coalesce(public.alert_place(new.property_id), ''), 'Owner: ' || public.alert_owner(new.owner_id),
      'Items: ' || jsonb_array_length(new.items), 'It goes to ' || new.sent_to || '.'), 'admin/repairs', new.booking_id);
  return null;
end $$;
drop trigger if exists alerts_quotes on public.repair_quote_requests;
create trigger alerts_quotes after insert on public.repair_quote_requests for each row execute function public.alerts_quotes();

-- ---------- Sakhas and applicants' phone tests ----------
create or replace function public.alerts_inspectors() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    perform public.admin_alert('sdel:' || old.id, 'Sakha deleted: ' || old.name, 'They had no visits, so nothing of theirs is kept.', 'admin/inspectors');
  elsif tg_op = 'INSERT' then
    perform public.admin_alert('snew:' || new.id, 'New sakha added: ' || new.name, 'Status: Applied. Do their checks on the Sakhas page.', 'admin/inspectors');
  elsif new.deleted_at is not null and old.deleted_at is null then
    perform public.admin_alert('sdel:' || new.id, 'Sakha deleted: ' || new.name, 'Their name stays on their past visits.', 'admin/inspectors');
  elsif new.status is distinct from old.status then
    perform public.admin_alert('sst:' || new.id || ':' || new.status || ':' || extract(epoch from now()), 'Sakha ' || new.name || ' is now ' || initcap(new.status),
      'Was: ' || initcap(old.status), 'admin/inspectors');
  end if;
  return null;
end $$;
drop trigger if exists alerts_inspectors on public.inspectors;
create trigger alerts_inspectors after insert or update or delete on public.inspectors for each row execute function public.alerts_inspectors();

create or replace function public.alerts_tests() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'uploading' and old.status is distinct from 'uploading' then
    perform public.admin_alert('tstart:' || new.id || ':' || extract(epoch from coalesce(new.started_at, now())), 'Phone camera test started: ' || coalesce(new.name, 'an applicant'),
      concat_ws(E'\n', 'Phone: ' || new.device, 'Started ' || public.ist(coalesce(new.started_at, now())) || ' IST.'), 'admin/inspectors');
  elsif new.status = 'ready' and old.status is distinct from 'ready' then
    perform public.admin_alert('tready:' || new.id || ':' || extract(epoch from coalesce(new.completed_at, now())), 'Phone camera test video in: ' || coalesce(new.name, 'an applicant'),
      concat_ws(E'\n', 'Length: ' || coalesce(round(new.duration_s / 60.0) || ' min', 'not known'), 'Phone: ' || new.device, 'Watch it on the Sakhas page.'), 'admin/inspectors');
  end if;
  return null;
end $$;
drop trigger if exists alerts_tests on public.camera_tests;
create trigger alerts_tests after update of status on public.camera_tests for each row execute function public.alerts_tests();

-- ---------- Messages that couldn't go out ----------
create or replace function public.alerts_failed_sends() returns trigger
language plpgsql security definer set search_path = public as $$
declare ref text;
begin
  if new.kind = 'admin_alert' or new.status is not distinct from old.status then return null; end if;
  if new.status = 'skipped' or (new.status = 'failed' and new.attempts >= 5) then
    select b.ref into ref from public.bookings b where b.id = new.booking_id;
    perform public.admin_alert('send:' || new.id || ':' || new.status, 'A message couldn''t be sent: ' || replace(new.kind, '_', ' ') || coalesce(' for ' || ref, ''),
      concat_ws(E'\n', 'Why: ' || coalesce(new.last_error, 'not known'), case when new.status = 'failed' then 'It was tried 5 times. Send it again from the Setup page.' end),
      'admin/setup', new.booking_id);
  end if;
  return null;
end $$;
drop trigger if exists alerts_failed_sends on public.notifications;
create trigger alerts_failed_sends after update of status on public.notifications for each row execute function public.alerts_failed_sends();
