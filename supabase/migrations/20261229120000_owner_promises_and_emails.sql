-- Owner promises, booking only once a place is checked, and an email to the owner at every step (29 Dec 2026).

-- ---------- Promises ticked at sign-up and at each booking ----------
-- Which version of the boxes an owner ticked, and when. The wording of each version is in assets/live.js.
alter table public.profiles add column if not exists owner_terms_version text;
alter table public.profiles add column if not exists owner_terms_at timestamptz;
alter table public.bookings add column if not exists declared_version text;
alter table public.bookings add column if not exists declared_at timestamptz;

create or replace function public.accept_owner_terms(p_version text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if coalesce(trim(p_version), '') = '' or length(p_version) > 40 then
    raise exception 'Which promises?' using errcode = '22023';
  end if;
  update public.profiles set owner_terms_version = p_version, owner_terms_at = now() where id = auth.uid();
end $$;
revoke execute on function public.accept_owner_terms(text) from public, anon;
grant execute on function public.accept_owner_terms(text) to authenticated;

-- Owners can't write these themselves: only accept_owner_terms and the booking server do.
-- Runs as the caller, so a direct update from the site is "authenticated" and accept_owner_terms is not.
create or replace function public.profiles_terms_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated', 'anon')
     and (new.owner_terms_version is distinct from old.owner_terms_version or new.owner_terms_at is distinct from old.owner_terms_at) then
    new.owner_terms_version := old.owner_terms_version;
    new.owner_terms_at := old.owner_terms_at;
  end if;
  return new;
end $$;
drop trigger if exists profiles_terms_guard on public.profiles;
create trigger profiles_terms_guard before update on public.profiles for each row execute function public.profiles_terms_guard();

-- ---------- Email to the owner at every step ----------
alter table public.notifications add column if not exists owner_id uuid references public.profiles (id) on delete cascade;
do $$ declare c text;
begin
  for c in select conname from pg_constraint where conrelid = 'public.notifications'::regclass and contype = 'c'
           and pg_get_constraintdef(oid) like '%kind%' loop
    execute format('alter table public.notifications drop constraint %I', c);
  end loop;
end $$;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('booking_paid', 'visit_set', 'visit_assigned', 'video_ready', 'report_ready', 'repair_quote', 'admin_alert', 'owner_note'));

-- One email to an owner. The body's paragraphs are split by blank lines; link is a dashboard address after the #.
create or replace function public.owner_note(p_owner uuid, p_key text, p_subject text, p_body text, p_link text default null, p_booking uuid default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_owner is null then return; end if;
  insert into public.notifications (kind, owner_id, booking_id, dedupe_key, subject, body, link)
  values ('owner_note', p_owner, p_booking, 'owner:' || p_key, left(p_subject, 200), left(p_body, 4000), p_link)
  on conflict (dedupe_key) do nothing;
exception when others then
  raise warning 'owner_note: %', sqlerrm;   -- never block the step itself
end $$;
revoke execute on function public.owner_note(uuid, text, text, text, text, uuid) from public, anon, authenticated;

-- Welcome, once they've ticked the sign-up promises (so sakha and admin accounts get none).
create or replace function public.owner_notes_profiles() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.owner_terms_at is not null and old.owner_terms_at is null then
    perform public.owner_note(new.id, 'welcome:' || new.id, 'Welcome to mamaBARI',
      'Welcome to mamaBARI' || coalesce(', ' || nullif(split_part(trim(new.full_name), ' ', 1), ''), '') || '.' || E'\n\n' ||
      'Here''s what happens next. Add your place in Kolkata and send its papers: the property tax bill, an electricity bill, your ID and two pages of the deed.' || E'\n\n' ||
      'We check them, and once your place is verified you can book an inspection. We''ll email you at each step.',
      'home');
  end if;
  return null;
end $$;
drop trigger if exists owner_notes_profiles on public.profiles;
create trigger owner_notes_profiles after update of owner_terms_at on public.profiles for each row execute function public.owner_notes_profiles();

-- Papers received, and every change to the place's check.
create or replace function public.owner_notes_properties() returns trigger
language plpgsql security definer set search_path = public as $$
declare k text := new.id || ':' || extract(epoch from now())::bigint;
        note text := nullif(trim(coalesce(new.ownership_note, '')), '');
begin
  if new.papers_sent_at is not null and (tg_op = 'INSERT' or new.papers_sent_at is distinct from old.papers_sent_at) then
    perform public.owner_note(new.owner_id, 'papers:' || new.id || ':' || extract(epoch from new.papers_sent_at)::bigint,
      'We''ve got your papers for ' || new.label,
      'Thanks for sending the papers for ' || new.label || '.' || E'\n\n' ||
      'We''re checking them with the municipality, the electricity supplier and the registration office. You don''t need to do anything.' || E'\n\n' ||
      'You can book an inspection once your place is verified. We''ll email you as soon as it is.',
      'place/' || new.id || '/papers');
    return null;
  end if;
  if tg_op = 'UPDATE' and new.deed_doc_path is not null and old.deed_doc_path is null and new.ownership_status = 'free_ok' then
    perform public.owner_note(new.owner_id, 'deed:' || k, 'We''ve got the deed for ' || new.label,
      'Thanks for sending the deed for ' || new.label || '. We''re checking it now.' || E'\n\n' ||
      'Once it''s checked, your place is fully verified and you can book paid inspections. We''ll email you when it''s done.',
      'place/' || new.id || '/papers');
    return null;
  end if;
  if tg_op = 'UPDATE' and new.ownership_status is distinct from old.ownership_status then
    if new.ownership_status = 'verified' then
      perform public.owner_note(new.owner_id, 'verified:' || k, new.label || ' is verified',
        'We''ve checked your papers, and ' || new.label || ' is fully verified.' || E'\n\n' ||
        'You can book an inspection now.', 'service/inspection');
    elsif new.ownership_status = 'free_ok' then
      perform public.owner_note(new.owner_id, 'freeok:' || k, new.label || ' is verified for your free inspection',
        'We''ve checked your ID and bills, and ' || new.label || ' is verified for your free first inspection. You can book it now.' || E'\n\n' ||
        case when new.deed_doc_path is null then 'Before a paid inspection, send us the deed and we''ll check it.'
             else 'We''re still checking the deed. Once that''s done, you can book paid inspections too.' end,
        'service/inspection');
    elsif new.ownership_status = 'rejected' then
      perform public.owner_note(new.owner_id, 'needmore:' || k, 'We need a bit more for ' || new.label,
        'We couldn''t finish checking the papers for ' || new.label || ' yet.' || E'\n\n' ||
        coalesce('What we need: ' || note || E'\n\n', '') ||
        'Send it from your place''s papers page, and we''ll check again.', 'place/' || new.id || '/papers');
    elsif new.ownership_status = 'declined' then
      perform public.owner_note(new.owner_id, 'declined:' || k, 'We couldn''t confirm ' || new.label,
        'We couldn''t confirm that ' || new.label || ' is yours, so it can''t be booked.' ||
        coalesce(E'\n\n' || 'Our note: ' || note, '') || E'\n\n' ||
        'If you think that''s wrong, reply to this email.', 'home');
    end if;
  end if;
  return null;
end $$;
drop trigger if exists owner_notes_properties on public.properties;
create trigger owner_notes_properties after insert or update on public.properties for each row execute function public.owner_notes_properties();

-- A booking's steps the older emails don't cover: the visit done, and a cancellation.
-- (Booking confirmed, sakha assigned, video ready and summary ready already have their own emails.)
create or replace function public.owner_notes_bookings() returns trigger
language plpgsql security definer set search_path = public as $$
declare pl text := coalesce((select label from public.properties where id = new.property_id), 'your place');
begin
  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    if new.status = 'visited' then
      perform public.owner_note(new.owner_id, 'visited:' || new.id, 'Your sakha has finished at ' || pl,
        'Your sakha (property inspector) has finished the visit to ' || pl || ' (booking ' || new.ref || ').' || E'\n\n' ||
        'We''ll email you when the walkthrough video is ready to watch, and again when the summary is ready.',
        'booking/' || new.ref, new.id);
    elsif new.status = 'cancelled' then
      perform public.owner_note(new.owner_id, 'cancelled:' || new.id, 'Booking ' || new.ref || ' is cancelled',
        'Your booking ' || new.ref || ' for ' || pl || ' is cancelled.' || E'\n\n' ||
        case when new.free_offer or coalesce(new.amount_paise, 0) = 0 or new.paid_at is null then 'There''s nothing to refund.'
             else 'If you paid, our refunds and cancellations policy says what comes back to you, and we''ll email you about it.' end ||
        E'\n\n' || 'If you didn''t expect this, reply to this email.', 'booking/' || new.ref, new.id);
    end if;
  end if;
  return null;
end $$;
drop trigger if exists owner_notes_bookings on public.bookings;
create trigger owner_notes_bookings after update on public.bookings for each row execute function public.owner_notes_bookings();

-- ---------- Booking only once a place is checked ----------
-- New bookings are made only by the create-order server, which now needs the place set to
-- OK for free visit (for the free first inspection) or Fully verified. Owners can't insert bookings themselves.
