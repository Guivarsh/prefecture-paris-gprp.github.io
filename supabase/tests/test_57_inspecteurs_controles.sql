-- Les inspecteurs des finances publiques gèrent tous les contrôles fiscaux, quel qu'en soit l'auteur.
create temp table u as select
  tests.create_user('Directeur contrôles', '100000000000000571') as dir,
  tests.create_user('Inspecteur contrôles', '100000000000000572') as insp;
grant select on u to authenticated;
select tests.approve((select dir from u), array['finance.controls']);
select tests.approve((select insp from u), array[]::text[]);
update public.profiles set grade_id = (select id from public.grades where name = 'Inspecteur des finances publiques') where id = (select insp from u);
insert into public.companies(code, name, activity) values ('ENT-CTRL57', 'Garage Contrôle', 'Garage');
create temp table k(ct uuid, co uuid);
insert into k(co) select id from public.companies where code = 'ENT-CTRL57';
grant all on k to authenticated;

select tests.login((select dir from u));
update k set ct = public.tax_control_open((select co from k), 'ciblage', 'Écart', null);
select tests.logout();

select tests.login((select insp from u));
select tests.ok(private.has_perm('finance.controls'), 'le grade d''inspecteur donne finance.controls');
select tests.ok((select count(*) from public.tax_controls where id = (select ct from k)) = 1, 'l''inspecteur voit le contrôle d''un autre');
select public.tax_control_convoke((select ct from k), now() + interval '1 day', 'Bureau 3', null);
select public.tax_control_update((select ct from k), 'en_cours', 'Examen des livres');
select tests.ok((select status = 'en_cours' and findings = 'Examen des livres' from public.tax_controls where id = (select ct from k)), 'l''inspecteur modifie le contrôle d''un autre');
select public.tax_control_close((select ct from k), 'conforme', 'RAS', null);
select tests.ok((select status = 'clos' from public.tax_controls where id = (select ct from k)), 'l''inspecteur clôt le contrôle d''un autre');
select public.tax_control_open((select co from k), 'ciblage', 'Nouveau', null);
select tests.ok((select count(*) from public.tax_controls t where t.company_id = (select co from k)) = 2, 'l''inspecteur ouvre un contrôle');
select tests.logout();
