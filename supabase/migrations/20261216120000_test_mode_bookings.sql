-- 1) A free first inspection (booked with a code) now gets the "booking confirmed" email too. Before,
--    only a paid booking did, because a free one has no payment time.
-- 2) pricing_settings.owners_can_pay: see below.
-- Safe to run more than once.
create or replace function public.bookings_notify() returns trigger
language plpgsql security definer set search_path = public as $$
declare slot text;
begin
  slot := coalesce(new.visit_at::text, new.visit_date::text || ' ' || new.time_slot);
  if new.status = 'paid' and (tg_op = 'INSERT' or old.status is distinct from 'paid')
     and (new.paid_at is not null or new.free_offer) then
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

-- While Razorpay is on test keys, owners can't start a paid booking unless this is on (the admin can
-- always try a test payment). With live keys it doesn't matter: owners can always pay.
alter table public.pricing_settings add column if not exists owners_can_pay boolean not null default false;

notify pgrst, 'reload schema';
