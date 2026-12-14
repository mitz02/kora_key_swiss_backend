-- Enable Supabase Realtime for inbound payment alerts.
-- Without this, `postgres_changes` INSERT subscriptions on payment_transactions
-- subscribe successfully but emit nothing. (The app also polls, so alerts work
-- even if this is not applied — this makes them instant.)
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'payment_transactions'
  ) then
    alter publication supabase_realtime add table public.payment_transactions;
  end if;
end $$;
