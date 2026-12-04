-- Contrôles fiscaux : les inspecteurs des finances publiques consultent, ouvrent,
-- modifient et clôturent tous les contrôles, quel qu'en soit l'auteur
-- (les fonctions tax_control_* ne filtrent que sur la permission finance.controls).
insert into public.grade_permissions(grade_id, permission_code)
  select g.id, 'finance.controls' from public.grades g where g.name = 'Inspecteur des finances publiques'
on conflict do nothing;
