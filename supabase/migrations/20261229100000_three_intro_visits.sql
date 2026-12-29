-- The ₹1,499 introductory price now covers each owner's first 3 inspections, not 5.
alter table public.pricing_settings alter column intro_visits set default 3;
update public.pricing_settings set intro_visits = 3, updated_at = now() where id = 1;
