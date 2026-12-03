-- Les services publics n'ont plus de compte bancaire : seule la Préfecture en a un.
-- Les services gardent leurs enveloppes (plafonds de dépense). Une demande accordée « avec versement »
-- est payée directement depuis le compte de la Préfecture.
-- Les soldes restants des services sont abandonnés (décision de la direction), l'historique est conservé.

alter table public.budget_movements drop constraint if exists budget_movements_kind_check;
alter table public.budget_movements add constraint budget_movements_kind_check
  check (kind in ('depot', 'retrait', 'transfert', 'repartition', 'demande', 'contrat', 'impots', 'salaires', 'prevision', 'import', 'correction', 'cloture'));

-- Clôture : une écriture remet chaque solde de service à zéro (le registre reste immuable).
insert into public.budget_movements(account_id, amount, kind, label, created_by_name)
select a.id, -private.budget_balance(a.id), 'cloture',
  'Clôture du compte bancaire : les services n''ont plus de compte bancaire (solde abandonné)', 'Préfecture'
from public.budget_accounts a where a.kind <> 'prefecture' and private.budget_balance(a.id) <> 0;

-- Seul le compte de la Préfecture reçoit des écritures bancaires.
create or replace function private.require_bank_account(p_account uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.budget_accounts where id = p_account) then raise exception 'Compte introuvable' using errcode = 'P0002'; end if;
  if (select kind from public.budget_accounts where id = p_account) <> 'prefecture' then
    raise exception 'Les services publics n''ont pas de compte bancaire : seule la Préfecture en a un. Gérez le budget du service par ses enveloppes.'
      using errcode = '22023';
  end if;
end $$;

create or replace function private.budget_write(p_account uuid, p_envelope uuid, p_amount bigint, p_kind text, p_label text,
  p_ref text default null, p_transfer uuid default null, p_request uuid default null, p_forecast uuid default null,
  p_allow_overdraft boolean default false, p_effective date default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_bal bigint;
begin
  perform private.require_bank_account(p_account);
  if p_amount < 0 and not coalesce(p_allow_overdraft, false) then
    v_bal := private.budget_balance(p_account);
    if v_bal + p_amount < 0 then
      raise exception 'Solde insuffisant sur le compte %, % disponibles, % nécessaires', private.budget_name(p_account, null), private.euro(v_bal), private.euro(-p_amount)
        using errcode = '22023', hint = 'overdraft';
    end if;
  end if;
  insert into public.budget_movements(account_id, envelope_id, amount, kind, label, ref, transfer_id, request_id, forecast_id, effective_on, created_by, created_by_name)
  values (p_account, null, p_amount, p_kind, p_label, p_ref, p_transfer, p_request, p_forecast,
    coalesce(p_effective, (now() at time zone 'Europe/Paris')::date), auth.uid(), private.actor_name())
  returning id into v_id;
  return v_id;
end $$;

-- Contrats et prévisions : uniquement sur le compte de la Préfecture.
create or replace function private.budget_bank_only_trg()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_bank_account(new.account_id);
  return new;
end $$;
drop trigger if exists budget_contracts_bank_only on public.budget_contracts;
create trigger budget_contracts_bank_only before insert or update of account_id on public.budget_contracts
  for each row execute function private.budget_bank_only_trg();
drop trigger if exists budget_forecasts_bank_only on public.budget_forecasts;
create trigger budget_forecasts_bank_only before insert or update of account_id on public.budget_forecasts
  for each row execute function private.budget_bank_only_trg();

-- Demande accordée avec versement : retrait du compte de la Préfecture, au profit du service.
create or replace function private.budget_request_apply(p_request uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.budget_requests; v_pref uuid := (select id from public.budget_accounts where kind = 'prefecture');
  v_paid boolean := false; v_label text;
begin
  select * into r from public.budget_requests where id = p_request for update;
  if coalesce(r.amount_granted, 0) > 0 then
    v_label := 'Demande ' || r.ref || ' — ' || r.object;
    perform private.envelope_write(r.envelope_id, -r.amount_granted, 'demande', v_label, r.id, coalesce(r.decision_overdraft, false));
    if coalesce(r.decision_pay, true) and v_pref is not null and r.account_id <> v_pref then
      perform private.budget_write(v_pref, null, -r.amount_granted, 'demande', v_label || ' → versé à ' || private.budget_name(r.account_id, null),
        r.ref, null, r.id, null, coalesce(r.decision_overdraft, false));
      v_paid := true;
    end if;
  end if;
  update public.budget_requests set status = r.pending_status, pending_status = null,
    paid_from_prefecture = case when coalesce(r.amount_granted, 0) > 0 then v_paid end,
    decided_by = auth.uid(), decided_by_name = private.actor_name(), decided_at = now()
  where id = r.id;
  perform private.budget_notify_members(r.account_id, 'Décision sur ' || r.ref || ' : ' || case r.pending_status when 'accordee' then 'accordée' when 'partielle' then 'accordée en partie' else 'refusée' end,
    '/budget/demande/' || r.id, 'dm-decide-' || r.id);
  perform private.budget_document('decision', r.account_id, r.id, null);
  return r.pending_status;
end $$;
