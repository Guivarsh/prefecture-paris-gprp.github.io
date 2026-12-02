-- 0045 — Mise à jour en direct des enveloppes (plusieurs personnes à la fois).
alter publication supabase_realtime add table public.budget_envelope_movements;
alter publication supabase_realtime add table public.budget_movements;
