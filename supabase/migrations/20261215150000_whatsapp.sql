-- Inspectors get their visits by WhatsApp, sent with one tap from the admin's own phone.
-- The booking page builds the whole message (time, address, keys, what to film, their phone
-- link), so nothing here sends anything. Owners' emails stay automatic.

-- The inspector's WhatsApp number, so the message opens straight in their chat.
alter table public.inspector_contacts add column if not exists whatsapp text;
alter table public.inspector_contacts drop constraint if exists inspector_contacts_whatsapp_check;
alter table public.inspector_contacts add constraint inspector_contacts_whatsapp_check
  check (whatsapp is null or whatsapp ~ '^\+?[0-9][0-9 ]{7,19}$');

-- The inspector's current phone link key, for the admin to put in the WhatsApp message.
-- Null when there's no link yet, or the link was made before keys were kept.
create or replace function public.inspector_link_key(p_inspector uuid)
returns text language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  return (select l.link_key from public.inspector_links l where l.inspector_id = p_inspector);
end $$;
revoke execute on function public.inspector_link_key(uuid) from public, anon;
grant  execute on function public.inspector_link_key(uuid) to authenticated;

-- Only queue an automatic message to an inspector who can get one (Telegram linked, or an
-- email address). Everyone else gets it by WhatsApp from the booking page.
create or replace function public.bookings_notify() returns trigger
language plpgsql security definer set search_path = public as $$
declare slot text;
begin
  slot := coalesce(new.visit_at::text, new.visit_date::text || ' ' || new.time_slot);
  if new.status = 'paid' and (tg_op = 'INSERT' or old.status is distinct from 'paid') and new.paid_at is not null then
    perform public.queue_notification('booking_paid', new.id, null, 'paid:' || new.id);
  end if;
  if new.status in ('paid', 'scheduled') and new.inspector_id is not null and (tg_op = 'INSERT'
      or old.inspector_id is distinct from new.inspector_id or old.visit_date is distinct from new.visit_date
      or old.time_slot is distinct from new.time_slot or old.visit_at is distinct from new.visit_at
      or old.status not in ('paid', 'scheduled')) then
    if exists (select 1 from public.inspector_contacts c where c.inspector_id = new.inspector_id
               and (c.telegram_chat_id is not null or c.email is not null)) then
      perform public.queue_notification('visit_assigned', new.id, new.inspector_id,
        'assigned:' || new.id || ':' || new.inspector_id || ':' || slot);
    end if;
    perform public.queue_notification('visit_set', new.id, new.inspector_id,
      'set:' || new.id || ':' || new.inspector_id || ':' || slot);
  end if;
  if new.status = 'report_ready' and (tg_op = 'INSERT' or old.status is distinct from 'report_ready') then
    perform public.queue_notification('report_ready', new.id, null, 'report:' || new.id);
  end if;
  return null;
end $$;
