-- =============================================================================
-- 0021 — Absences dans le calendrier (détail au clic) et suppression par
-- l'agent concerné ou par la direction (rh.absences). Une absence supprimée
-- disparaît des listes et du calendrier ; la trace reste au journal d'audit.
-- =============================================================================
alter table public.hr_absences drop constraint hr_absences_status_check;
alter table public.hr_absences add constraint hr_absences_status_check check (status in ('declaree', 'validee', 'refusee', 'annulee', 'supprimee'));
alter table public.hr_absences add column deleted_at timestamptz, add column deleted_by uuid references public.profiles(id),
  add column deleted_by_name text, add column delete_reason text;

create or replace function public.hr_absence_delete(p_id uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.hr_absences; v_rh boolean := private.has_perm('rh.absences'); v_self boolean;
begin
  select * into a from public.hr_absences where id = p_id for update;
  if a.id is null or a.status = 'supprimee' then raise exception 'Absence introuvable ou déjà supprimée' using errcode = 'P0002'; end if;
  v_self := private.is_my_agent_id(a.agent_id);
  if not (v_rh or v_self) then raise exception 'Seuls l''agent concerné et la direction peuvent supprimer cette absence' using errcode = '42501'; end if;
  if a.origin = 'sanction' and not v_rh then
    raise exception 'Une absence liée à une sanction ne peut être supprimée que par la direction' using errcode = '42501';
  end if;
  update public.hr_absences set status = 'supprimee', deleted_at = now(), deleted_by = auth.uid(), deleted_by_name = private.actor_name(),
    delete_reason = nullif(trim(coalesce(p_reason, '')), '')
  where id = p_id;
  perform private.audit('absence_delete', 'hr_absences', p_id::text, to_jsonb(a), jsonb_build_object('status', 'supprimee'), 'rh', p_reason);
  if v_self and not v_rh then
    perform private.notify_perm('rh.absences', 'rh', (select first_name || ' ' || upper(last_name) from public.agents where id = a.agent_id)
      || ' a supprimé son absence du ' || to_char(a.starts_on, 'DD/MM') || ' au ' || to_char(a.ends_on, 'DD/MM'), p_reason,
      '/rh/agents/' || a.agent_id, 'normal', 'hr_absences', p_id::text, 'abs-del-' || p_id);
  elsif not v_self then
    perform private.notify_agent(a.agent_id, 'rh', 'Votre absence du ' || to_char(a.starts_on, 'DD/MM') || ' au ' || to_char(a.ends_on, 'DD/MM')
      || ' a été supprimée par la direction', '/mon-espace');
  end if;
end $$;

-- Absences affichées dans le calendrier. Le motif et les détails ne sont
-- visibles que par les RH et l'agent lui-même ; le reste du personnel
-- habilité au calendrier voit seulement « absent ».
create or replace function public.calendar_absences(p_from date, p_to date)
returns table (id uuid, agent_id uuid, agent_name text, starts_on date, ends_on date, status text, origin text, reason text,
  created_by_name text, created_at timestamptz, decided_by_name text, decided_at timestamptz, decision_note text,
  justification_path text, details boolean, can_delete boolean, mine boolean)
language sql stable security definer set search_path = '' as $$
  with ctx as (
    select private.has_any_perm(array['rh.read', 'rh.absences']) as rh, private.has_perm('rh.absences') as rh_abs,
      private.has_any_perm(array['calendar.read', 'calendar.write']) as cal
  )
  select a.id, a.agent_id, ag.first_name || ' ' || upper(ag.last_name), a.starts_on, a.ends_on, a.status, a.origin,
    case when c.rh or m.mine then a.reason end, case when c.rh or m.mine then a.created_by_name end, a.created_at,
    case when c.rh or m.mine then a.decided_by_name end, case when c.rh or m.mine then a.decided_at end,
    case when c.rh or m.mine then a.decision_note end, case when c.rh or m.mine then a.justification_path end,
    c.rh or m.mine, c.rh_abs or (m.mine and a.origin <> 'sanction'), m.mine
  from public.hr_absences a
  join public.agents ag on ag.id = a.agent_id
  cross join ctx c
  cross join lateral (select private.is_my_agent_id(a.agent_id) as mine) m
  where a.status in ('declaree', 'validee') and a.starts_on < p_to and a.ends_on >= p_from
    and (c.rh or c.cal or m.mine)
  order by a.starts_on, ag.last_name
$$;

grant execute on function public.hr_absence_delete(uuid, text), public.calendar_absences(date, date) to authenticated;
