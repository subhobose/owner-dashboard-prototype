-- The number a sakha calls for help from their phone page (Call for help). Set on Admin → Setup and messages.
-- pricing_settings is readable by anyone, so the phone page can read it without an account.
alter table public.pricing_settings add column if not exists help_phone text
  check (help_phone is null or help_phone ~ '^\+?[0-9 ]{8,18}$');
