-- Avis d'imposition en image : produit par l'Edge Function budget-docs (même moteur que les
-- bulletins du budget), joint au message Discord « Bulletin d'imposition émis », puis produit
-- de nouveau avec le tampon « PAYÉ » une fois le bulletin réglé. L'espace entreprise affiche l'avis.

alter table public.tax_assessments
  add column if not exists image_status text check (image_status in ('pending', 'generated', 'failed')),
  add column if not exists image_path text,
  add column if not exists image_attempts int not null default 0,
  add column if not exists image_error text,
  add column if not exists discord_sent boolean not null default false;

-- Les colonnes de l'image sont modifiables (le reste du bulletin reste immuable).
create or replace function private.protect_assessment()
returns trigger language plpgsql as $$
declare v_free text[] := array['status', 'paid_at', 'pdf_path', 'pdf_status', 'pdf_error', 'image_status', 'image_path', 'image_attempts', 'image_error', 'discord_sent'];
begin
  if current_setting('app.import', true) = 'on' then return new; end if;
  if (to_jsonb(new) - v_free) is distinct from (to_jsonb(old) - v_free) then
    raise exception 'Un bulletin émis est immuable : émettre une nouvelle version' using errcode = '42501';
  end if;
  return new;
end $$;

-- Nouvel avis : image à produire ; changement de statut (payé…) : image à refaire.
create or replace function private.assessment_image_flag()
returns trigger language plpgsql as $$
begin
  if current_setting('app.import', true) = 'on' then return new; end if;
  if tg_op = 'INSERT' then
    new.image_status := 'pending'; new.image_attempts := 0;
  elsif new.status is distinct from old.status and new.status in ('a_payer', 'payee') then
    new.image_status := 'pending'; new.image_attempts := 0; new.image_error := null;
  end if;
  return new;
end $$;
drop trigger if exists tax_assessments_image on public.tax_assessments;
create trigger tax_assessments_image before insert or update of status on public.tax_assessments
  for each row execute function private.assessment_image_flag();

-- Message Discord de l'avis (une fois par bulletin), image jointe si disponible.
create or replace function private.assessment_discord(p_id uuid, p_path text)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.tax_assessments; e public.notification_events; v_name text; v_period text; v_msg text;
begin
  select * into a from public.tax_assessments where id = p_id for update;
  if a.id is null or a.discord_sent then return; end if;
  update public.tax_assessments set discord_sent = true where id = a.id;
  select * into e from public.notification_events where code = 'bulletin_emis';
  if e.code is not null and not e.enabled then return; end if;
  v_name := coalesce(a.snapshot -> 'company' ->> 'name', (select name from public.companies where id = a.company_id));
  v_period := a.snapshot -> 'declaration' ->> 'period';
  v_msg := case when a.status = 'payee' or a.amount <= 0
    then 'Votre avis d''imposition ' || coalesce(v_period, '') || ' est disponible : rien à régler.'
    else 'Votre avis d''imposition ' || coalesce(v_period, '') || ' est disponible : à régler avant le '
      || to_char(a.due_at at time zone 'Europe/Paris', 'DD/MM/YYYY') || '.' end;
  insert into public.discord_outbox(event_type, idempotency_key, company_id, message, link, payload)
  values ('bulletin_emis', 'assessment-' || a.id, a.company_id, v_msg, '/entreprise/' || a.company_id || '?onglet=bulletins',
    jsonb_build_object('message', v_msg, 'entreprise', v_name, 'montant', private.euro(a.amount), 'ref', a.ref)
      || case when p_path is not null and coalesce(e.attach_document, true)
           then jsonb_build_object('attachment', jsonb_build_object('bucket', 'company-files', 'path', p_path, 'name', a.ref || '.png')) else '{}'::jsonb end)
  on conflict (idempotency_key) do nothing;
end $$;

-- Pour l'Edge Function : avis à dessiner (le compteur limite les nouvelles tentatives).
create or replace function public.assessment_images_pending(p_limit int default 5)
returns setof public.tax_assessments language plpgsql security definer set search_path = '' as $$
begin
  return query update public.tax_assessments t set image_attempts = t.image_attempts + 1
  where t.id in (select id from public.tax_assessments where image_status = 'pending' or (image_status = 'failed' and image_attempts < 5)
                 order by issued_at limit p_limit for update skip locked)
  returning t.*;
end $$;

create or replace function public.assessment_image_result(p_id uuid, p_path text, p_error text)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.tax_assessments;
begin
  select * into a from public.tax_assessments where id = p_id;
  if a.id is null then return; end if;
  if p_error is not null then
    update public.tax_assessments set image_status = 'failed', image_error = left(p_error, 500) where id = p_id;
    -- Après 3 échecs, le message part sans image (l'avis reste consultable dans l'espace entreprise).
    if a.image_attempts >= 3 and a.status in ('a_payer', 'payee') then perform private.assessment_discord(a.id, null); end if;
    return;
  end if;
  update public.tax_assessments set image_status = 'generated', image_path = p_path, image_error = null where id = p_id;
  if a.status in ('a_payer', 'payee') then perform private.assessment_discord(a.id, p_path); end if;
end $$;
revoke all on function public.assessment_images_pending(int), public.assessment_image_result(uuid, text, text) from public, anon, authenticated;
grant execute on function public.assessment_images_pending(int), public.assessment_image_result(uuid, text, text) to service_role;

update public.notification_events set variables = array(select distinct unnest(variables || array['montant', 'ref'])),
  description = 'Après validation d''une déclaration, avec l''avis d''imposition en image.'
where code = 'bulletin_emis';

-- Bulletins déjà émis : pas d'envoi rétroactif sur Discord, l'image sera produite pour l'espace entreprise.
update public.tax_assessments set discord_sent = true, image_status = 'pending', image_attempts = 0 where status in ('a_payer', 'payee');

-- Validation d'une déclaration : identique, sans l'annonce Discord immédiate (elle part avec l'image).
create or replace function public.declaration_review(p_declaration uuid, p_accept boolean, p_note text default null)
returns uuid language plpgsql security definer
set search_path = '' as $$
declare
  d public.tax_declarations; v_rules jsonb; v_assessment uuid; v_company public.companies; v_due timestamptz;
begin
  perform private.require_perm('finance.declarations');
  select * into d from public.tax_declarations where id = p_declaration for update;
  if d.id is null then raise exception 'Déclaration introuvable' using errcode = 'P0002'; end if;
  if d.status <> 'submitted' then raise exception 'Déclaration déjà traitée' using errcode = '22023'; end if;
  select * into v_company from public.companies where id = d.company_id;

  if not p_accept then
    if coalesce(trim(p_note), '') = '' then raise exception 'Motif de rejet obligatoire' using errcode = '22023'; end if;
    update public.tax_declarations set status = 'rejected', reviewed_by = auth.uid(), reviewed_at = now(), review_note = p_note
    where id = d.id;
    perform private.audit('declaration_reject', 'tax_declarations', d.id::text, null, null, 'fiscalite', p_note);
    perform private.notify_company(d.company_id, 'fiscalite', 'Déclaration ' || d.period || ' rejetée',
      '/entreprise/' || d.company_id || '/declarations', 'high', 'decl-reject-' || d.id);
    perform private.enqueue_discord('declaration_rejetee', 'decl-reject-' || d.id, d.company_id,
      'La déclaration ' || d.period || ' de ' || v_company.name || ' a été rejetée. Une nouvelle déclaration est attendue.',
      '/entreprise/' || d.company_id);
    return null;
  end if;

  select params into v_rules from public.tax_rule_versions where id = d.rule_version_id;
  v_due := now() + make_interval(days => coalesce((v_rules ->> 'delaiPaiementJours')::int, 0));
  update public.tax_declarations set status = 'validated', reviewed_by = auth.uid(), reviewed_at = now(), review_note = p_note
  where id = d.id;
  insert into public.tax_assessments(ref, company_id, declaration_id, version, supersedes_id, amount, due_at, snapshot, issued_by,
    status, paid_at)
  values (private.new_ref('BI'), d.company_id, d.id,
    1 + coalesce((select max(a.version) from public.tax_assessments a join public.tax_declarations x on x.id = a.declaration_id
                  where x.company_id = d.company_id and x.period = d.period), 0),
    (select a.id from public.tax_assessments a where a.declaration_id = d.supersedes_id order by version desc limit 1),
    d.total, v_due,
    jsonb_build_object('company', jsonb_build_object('id', v_company.id, 'code', v_company.code, 'name', v_company.name),
      'declaration', to_jsonb(d) - 'legacy', 'rules', v_rules, 'issuedAt', now()),
    auth.uid(),
    case when d.total <= 0 then 'payee' else 'a_payer' end,
    case when d.total <= 0 then now() end)
  returning id into v_assessment;

  perform private.audit('assessment_issue', 'tax_assessments', v_assessment::text, null,
    jsonb_build_object('declaration', d.id, 'amount', d.total), 'fiscalite', p_note);
  perform private.notify_company(d.company_id, 'fiscalite', 'Bulletin d''imposition ' || d.period || ' disponible',
    '/entreprise/' || d.company_id || '/bulletins', 'high', 'assessment-' || v_assessment);
  -- Discord : envoyé avec l'image de l'avis dès qu'elle est produite (assessment_image_result).
  return v_assessment;
end $$;
