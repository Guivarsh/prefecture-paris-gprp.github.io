-- =============================================================================
-- Dispense de la majoration de retard
-- Les Finances publiques peuvent dispenser une entreprise de la majoration
-- appliquée à une déclaration déposée après l'échéance :
--   * déclaration en attente : le total est corrigé, le bulletin sera émis sans majoration ;
--   * bulletin déjà émis et non soldé : une nouvelle version du bulletin est émise
--     sans majoration (mêmes échéance et paiements déjà reçus), la collecte du
--     convoyeur éventuelle est ajustée au nouveau montant.
-- La déclaration garde la mention « déposée en retard ».
-- =============================================================================

alter table public.tax_declarations
  add column late_waived_amount bigint,
  add column late_waived_at timestamptz,
  add column late_waived_by uuid references public.profiles(id),
  add column late_waived_by_name text,
  add column late_waived_reason text;

-- Seule la dispense peut modifier la majoration et le total d'une déclaration déposée.
create or replace function private.protect_declaration()
returns trigger language plpgsql as $$
declare v_free text[] := array['status', 'reviewed_by', 'reviewed_at', 'review_note'];
begin
  if current_setting('app.import', true) = 'on' then return new; end if;
  if current_setting('app.late_waiver', true) = 'on' then
    v_free := v_free || array['maj_pct', 'majoration', 'total', 'late_waived_amount', 'late_waived_at', 'late_waived_by', 'late_waived_by_name', 'late_waived_reason'];
  end if;
  if (to_jsonb(new) - v_free) is distinct from (to_jsonb(old) - v_free) then
    raise exception 'Une déclaration déposée est immuable : utiliser une déclaration rectificative' using errcode = '42501';
  end if;
  return new;
end $$;

-- Pendant une dispense, la collecte existante est ajustée au lieu d'être annulée et recréée.
create or replace function private.ev_assessment_convoy() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_convoy uuid; o record; v_reason text;
begin
  if current_setting('app.late_waiver', true) = 'on' then return new; end if;
  if tg_op = 'INSERT' then
    if new.issued_at < now() - interval '7 days' then return new; end if;  -- historique importé
    v_convoy := private.convoy_route(new.company_id);
    if v_convoy is null then return new; end if;
    if new.amount > 0 and new.status = 'a_payer' then
      perform private.convoy_order_new(new.company_id, v_convoy, 'recuperer', new.amount, 'Bulletin d''imposition ' || new.ref, new.id);
    elsif new.amount < 0 then
      perform private.convoy_order_new(new.company_id, v_convoy, 'remettre', -new.amount, 'Trop-perçu du bulletin ' || new.ref, new.id);
    end if;
  elsif new.status is distinct from old.status and new.status in ('payee', 'annulee', 'remplacee') then
    v_reason := case new.status when 'payee' then 'Bulletin payé directement aux Finances publiques'
                                when 'remplacee' then 'Bulletin remplacé (déclaration rectificative)' else 'Bulletin annulé' end;
    for o in select * from public.convoy_orders where assessment_id = new.id and direction = 'recuperer' and status in ('a_planifier', 'planifie') loop
      update public.convoy_orders set status = 'annule', cancel_reason = v_reason where id = o.id;
      perform private.convoy_log(o.id, 'Ordre annulé', v_reason);
      perform private.notify_company(o.convoy_id, 'fiscalite', 'Collecte annulée : ' || o.ref || ' — ' || v_reason, '/convoyage/' || o.convoy_id, 'normal', 'convoy-cancel-' || o.id);
    end loop;
  end if;
  return new;
end $$;

create or replace function public.declaration_waive_late(p_declaration uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d public.tax_declarations; a public.tax_assessments; v_new uuid; v_total bigint; v_paid bigint := 0; v_status text;
  v_name text := private.actor_name(); v_company text; o record;
begin
  perform private.require_perm('finance.declarations');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Un motif est obligatoire' using errcode = '22023'; end if;
  select * into d from public.tax_declarations where id = p_declaration for update;
  if d.id is null then raise exception 'Déclaration introuvable' using errcode = 'P0002'; end if;
  if d.status not in ('submitted', 'validated') then raise exception 'Cette déclaration n’est plus en vigueur' using errcode = '22023'; end if;
  if d.majoration <= 0 then raise exception 'Aucune majoration de retard sur cette déclaration' using errcode = '22023'; end if;
  if d.status = 'validated' then
    select * into a from public.tax_assessments where declaration_id = d.id and status in ('a_payer', 'payee') for update;
    if a.status = 'payee' then
      raise exception 'Le bulletin est déjà payé : la majoration ne peut plus être dispensée (enregistrez un remboursement si besoin)' using errcode = '22023';
    end if;
  end if;

  v_total := d.total - d.majoration;
  perform set_config('app.late_waiver', 'on', true);
  update public.tax_declarations set majoration = 0, maj_pct = 0, total = v_total,
    late_waived_amount = d.majoration, late_waived_at = now(), late_waived_by = auth.uid(), late_waived_by_name = v_name,
    late_waived_reason = trim(p_reason)
  where id = d.id;

  if a.id is not null then
    select coalesce(sum(amount), 0) into v_paid from public.company_payments where assessment_id = a.id;
    v_status := case when v_total <= 0 or v_paid >= v_total then 'payee' else 'a_payer' end;
    update public.tax_assessments set status = 'remplacee' where id = a.id;
    insert into public.tax_assessments(ref, company_id, declaration_id, version, supersedes_id, amount, due_at, snapshot, issued_by, status, paid_at)
    values (private.new_ref('BI'), a.company_id, d.id, a.version + 1, a.id, v_total, a.due_at,
      a.snapshot || jsonb_build_object('declaration', (select to_jsonb(x) - 'legacy' from public.tax_declarations x where x.id = d.id),
        'issuedAt', now(), 'dispenseRetard', jsonb_build_object('montant', d.majoration, 'motif', trim(p_reason), 'par', v_name, 'bulletinRemplace', a.ref)),
      auth.uid(), v_status, case when v_status = 'payee' then now() end)
    returning id into v_new;
    -- Les paiements déjà reçus restent acquis sur la nouvelle version.
    update public.company_payments set assessment_id = v_new where assessment_id = a.id;
    -- Collecte du convoyeur : montant ajusté (ou annulée si plus rien n'est dû).
    for o in select * from public.convoy_orders where assessment_id = a.id loop
      if o.status in ('a_planifier', 'planifie') and v_status = 'a_payer' then
        update public.convoy_orders set assessment_id = v_new, amount = v_total - v_paid,
          label = 'Bulletin d''imposition ' || (select ref from public.tax_assessments where id = v_new) where id = o.id;
        perform private.convoy_log(o.id, 'Montant ajusté : ' || private.euro(v_total - v_paid) || ' (majoration de retard dispensée)', p_reason);
        perform private.notify_company(o.convoy_id, 'fiscalite', 'Collecte ' || o.ref || ' : nouveau montant ' || private.euro(v_total - v_paid) || ' (majoration dispensée)',
          '/convoyage/' || o.convoy_id, 'normal', null);
      elsif o.status in ('a_planifier', 'planifie') then
        update public.convoy_orders set status = 'annule', cancel_reason = 'Plus rien à payer après dispense de la majoration' where id = o.id;
        perform private.convoy_log(o.id, 'Ordre annulé', 'Plus rien à payer après dispense de la majoration');
        perform private.notify_company(o.convoy_id, 'fiscalite', 'Collecte annulée : ' || o.ref || ' — majoration dispensée, plus rien à payer',
          '/convoyage/' || o.convoy_id, 'normal', null);
      else
        update public.convoy_orders set assessment_id = v_new where id = o.id;
      end if;
    end loop;
  end if;
  perform set_config('app.late_waiver', '', true);

  perform private.audit('declaration_waive_late', 'tax_declarations', d.id::text,
    jsonb_build_object('majoration', d.majoration, 'maj_pct', d.maj_pct, 'total', d.total, 'bulletin', a.ref),
    jsonb_build_object('majoration', 0, 'total', v_total, 'bulletin', v_new), 'fiscalite', p_reason);
  select name into v_company from public.companies where id = d.company_id;
  perform private.notify_company(d.company_id, 'fiscalite',
    'Majoration de retard dispensée (' || d.period || ') : ' || private.euro(d.majoration) || ' en moins'
      || case when v_new is not null then ' — nouveau bulletin émis' else '' end,
    '/entreprise/' || d.company_id || case when v_new is not null then '?onglet=bulletins' else '?onglet=declarations' end, 'high', 'late-waiver-' || d.id);
  return jsonb_build_object('majoration', d.majoration, 'total', v_total, 'assessment', v_new);
end $$;

grant execute on function public.declaration_waive_late(uuid, text) to authenticated;
