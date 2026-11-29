// @ts-nocheck — logique reprise telle quelle du script Node (JavaScript), vérifiée par l’import réel de la sauvegarde dans les tests SQL.
// Import de la sauvegarde « guichet-fiscal-sauvegarde » (logique partagée).
// Utilisée par scripts/import-backup.mjs (Node) et par l'Edge Function
// import-backup (Deno, lancée depuis le site). Reproductible et idempotent :
// chaque élément est identifié par son identifiant d'origine (legacy_id) ;
// une relance n'insère aucun doublon et n'écrase rien. L'appelant ouvre la
// transaction (begin) puis valide (commit) ou annule (rollback).
// deno-lint-ignore-file no-explicit-any
/* eslint-disable @typescript-eslint/no-explicit-any */

export type Query = (text: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }>;
export interface Report {
  source: { file: string; sha256: string; exportedAt: string; totaux: unknown };
  counts: Record<string, { inserted: number; alreadyPresent: number }>;
  warnings: Record<string, unknown>[];
  unmapped: Record<string, unknown>[];
}

async function sha1Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function checkBackup(backup: any): void {
  if (backup?.format !== 'guichet-fiscal-sauvegarde' || backup?.version !== 1) {
    throw new Error(`Format non reconnu : ${backup?.format} v${backup?.version}`);
  }
}

// Les tableaux JS seraient convertis en tableaux PostgreSQL : pour les colonnes
// jsonb, on sérialise explicitement avec json().
const json = (v: unknown) => (v === undefined || v === null ? null : JSON.stringify(v));

export async function importBackup(backup: any, opts: { fileName: string; sha256: string; q: Query }): Promise<Report> {
  checkBackup(backup);
  const { fileName, sha256, q } = opts;
  const C = backup.collections;
  const report: Report = { source: { file: fileName, sha256, exportedAt: backup.exportedAt, totaux: backup.totaux }, counts: {}, warnings: [], unmapped: [] };
  const count = (key: string, inserted: boolean) => {
    report.counts[key] ??= { inserted: 0, alreadyPresent: 0 };
    report.counts[key][inserted ? 'inserted' : 'alreadyPresent']++;
  };
  const warn = (code: string, detail: Record<string, unknown>) => report.warnings.push({ code, ...detail });
  const ref6 = (id: string) => id.slice(-6).toUpperCase();
  const discordFromMention = (s: string | null | undefined) => (/^<@!?(\d{5,25})>$/.exec(s ?? '') ?? [])[1] ?? null;
  const slug = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

  const imp = await q('insert into public.legacy_imports(source_file, source_exported_at, source_sha256, report) values ($1, $2, $3, $4) returning id',
    [fileName, backup.exportedAt, sha256, json({})]);
  const importId = imp.rows[0].id;

  // 1. Conservation brute de TOUS les documents -----------------------------
  // Une requête par collection (moins d'allers-retours : import rapide depuis le site).
  report.counts.legacy_records = { inserted: 0, alreadyPresent: 0 };
  for (const [collection, docs] of Object.entries(C)) {
    const total = Object.keys(docs ?? {}).length;
    if (total === 0) continue;
    const r = await q(`insert into public.legacy_records(collection, doc_id, data, import_id)
                       select $1, d.key, d.value, $3 from jsonb_each($2::jsonb) d
                       on conflict (collection, doc_id) do nothing`, [collection, json(docs), importId]);
    report.counts.legacy_records.inserted += r.rowCount ?? 0;
    report.counts.legacy_records.alreadyPresent += total - (r.rowCount ?? 0);
  }

  // 2. Règles fiscales (version 1 importée, uniquement si absente) ----------
  const cfg = C.config?.main;
  if (!cfg) throw new Error('config.main absent de la sauvegarde');
  const fiscalKeys = ['baremeIS', 'baremeCot', 'baremeCotBase', 'baremeMode', 'majoration', 'majorationOffice', 'majorationImpaye', 'delaiJours',
    'delaiPaiementJours', 'delaiReponseJours', 'delaiMiseEnDemeureJours', 'exoActive', 'exoIS', 'exoCot', 'exoPeriodes', 'exoDegressif',
    'periodicite', 'debutSuivi', 'tauxIS', 'tauxCot', 'salaireMin', 'devise', 'rappelEcheance', 'attestationJours'];
  const params = Object.fromEntries(fiscalKeys.filter((k) => k in cfg).map((k) => [k, cfg[k]]));
  params.timezone = 'Europe/Paris';
  const existingRules = await q("select 1 from public.tax_rule_versions where source = 'import' limit 1");
  if (existingRules.rowCount === 0) {
    const v = await q('select coalesce(max(version), 0) + 1 as v from public.tax_rule_versions');
    await q(`insert into public.tax_rule_versions(version, params, reason, source) values ($1, $2, $3, 'import')`,
      [v.rows[0].v, json(params), `Import de la sauvegarde du ${backup.exportedAt} (config.main.updatedAt ${cfg.updatedAt})`]);
    count('tax_rule_versions', true);
  } else count('tax_rule_versions', false);

  // Paramètres de paie, Discord (mentions de rôles), budgets : conservés en paramètres versionnés.
  for (const [key, value] of [['paie.import', cfg.payes], ['discord.role_mentions', cfg.servicesMentions],
    ['finances.budget_import', { budgetInitial: cfg.budgetInitial, enveloppes: cfg.enveloppes, enveloppesMois: cfg.enveloppesMois,
      dotations: cfg.dotations, servicesPublics: cfg.services, servicesReserves: cfg.servicesReserves, seuilTresor: cfg.seuilTresor,
      doubleValidation: cfg.doubleValidation, blanchiment: cfg.blanchiment, justiceDestinataire: cfg.justiceDestinataire }]]) {
    if (value === undefined) continue;
    const r = await q(`insert into public.settings_versions(key, version, value, reason)
                       select $1, 1, $2, 'Import de la sauvegarde' where not exists (select 1 from public.settings_versions where key = $1)`, [key, json(value)]);
    count('settings_versions', r.rowCount === 1);
  }
  if (C.rh?.modeleContrat) {
    const r = await q(`insert into public.settings_versions(key, version, value, reason)
                       select 'contrats.modele', 1, $1, 'Modèle de contrat importé (rh.modeleContrat)'
                       where not exists (select 1 from public.settings_versions where key = 'contrats.modele')`, [json(C.rh.modeleContrat)]);
    count('settings_versions', r.rowCount === 1);
  }

  // 3. Grades (avec taux d'origine en paramètre de paie) et services -------
  for (const [i, g] of (cfg.payes?.grades ?? []).entries()) {
    const r = await q('insert into public.grades(name, rank) values ($1, $2) on conflict (name) do nothing', [g.nom, i]);
    count('grades', r.rowCount === 1);
  }
  const serviceNames = [...new Set(Object.values(C.contratsTravail ?? {}).map((c) => c.service).filter(Boolean))];
  for (const name of serviceNames) {
    const r = await q('insert into public.services(code, name) values ($1, $2) on conflict do nothing', [slug(name) || 'service', name]);
    count('services', r.rowCount === 1);
  }
  const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  for (let i = 0; i < serviceNames.length; i++) for (let j = i + 1; j < serviceNames.length; j++) {
    if (norm(serviceNames[i]) === norm(serviceNames[j])) {
      warn('services_quasi_doublons', { a: serviceNames[i], b: serviceNames[j], action: 'Importés séparément : fusion à décider par un administrateur' });
    }
  }

  // 4. Entreprises, dirigeants, accès --------------------------------------
  const companies = Object.entries(C.entreprises ?? {}).sort((a, b) => a[1].createdAt.localeCompare(b[1].createdAt));
  const companyId = new Map();
  for (const [legacyId, e] of companies) {
    const legacy = { semainesPassees: e.semainesPassees ?? null, fermetureAdm: e.fermetureAdm ?? null, fermeLe: e.fermeLe ?? null,
      fermeMotif: e.fermeMotif ?? null, discord: e.discord ?? null, patron: e.patron ?? null };
    const r = await q(`insert into public.companies(legacy_id, name, activity, aliases, exemption_mode, activity_start_period, active, created_at, legacy)
                       values ($1, $2, $3, $4, $5, $6, $7, $8, $9) on conflict (legacy_id) do nothing returning id`,
      [legacyId, e.nom, e.secteur ?? null, e.alias ?? [], ['auto', 'accordee', 'aucune'].includes(e.exoneration) ? e.exoneration : 'auto',
        e.debutActivite ?? null, e.actif !== false, e.createdAt, json(legacy)]);
    count('companies', r.rowCount === 1);
    const id = r.rowCount === 1 ? r.rows[0].id : (await q('select id from public.companies where legacy_id = $1', [legacyId])).rows[0].id;
    companyId.set(legacyId, id);
    // Semaines dispensées par les Finances publiques (« semainesPassees ») → dispenses.
    for (const [period, w] of Object.entries(e.semainesPassees ?? {})) {
      if (!/^\d{4}-S\d{2}$/.test(period)) continue;
      const r = await q(`insert into public.company_period_waivers(company_id, period, reason, legacy_id, created_by_name, created_at)
        values ($1, $2, $3, $4, $5, coalesce($6::timestamptz, now())) on conflict do nothing`,
        [id, period, (w?.motif ?? 'Semaine dispensée (ancienne application)').toString().slice(0, 500).padEnd(2, '.'), `${legacyId}:${period}`, w?.byNom ?? null, w?.at ?? null]);
      count('company_period_waivers', r.rowCount === 1);
    }

    if (r.rowCount === 1) {
      const discordId = discordFromMention(e.discord);
      if (discordId && e.patron) {
        const l = await q(`insert into public.company_leaders(company_id, discord_id, rp_name, started_at, reason)
                           values ($1, $2, $3, $4, 'Dirigeant au moment de l''import (historique antérieur absent de la sauvegarde)') returning id`,
          [id, discordId, e.patron, e.createdAt]);
        await q(`insert into public.company_access(company_id, discord_id, role, leader_id, valid_from, reason)
                 values ($1, $2, 'dirigeant', $3, $4, 'Import de la sauvegarde')`, [id, discordId, l.rows[0].id, e.createdAt]);
        count('company_leaders', true);
      } else {
        warn('dirigeant_non_importable', { entreprise: e.nom, discord: e.discord, patron: e.patron, action: 'Désigner le dirigeant depuis la fiche entreprise' });
      }
      if (e.fermetureAdm) {
        await q(`insert into public.company_sanctions(ref, company_id, kind, reason, decided_on, authority, status, starts_at, legacy)
                 values ($1, $2, 'fermeture', $3, ($4::timestamptz at time zone 'Europe/Paris')::date, $5, 'active', $4, $6)`,
          [`SE-${ref6(legacyId)}`, id, e.fermetureAdm.motif ?? e.fermeMotif ?? 'Fermeture administrative', e.fermetureAdm.at, e.fermetureAdm.byNom ?? null, json(e.fermetureAdm)]);
        count('company_sanctions', true);
      }
    }
  }

  // 5. Déclarations (instantanés, jamais recalculées) -----------------------
  const decls = Object.entries(C.declarations ?? {});
  const decisions = C.decisions ?? {};
  const replacedBy = new Map(decls.filter(([, d]) => d.remplace).map(([id, d]) => [d.remplace, id]));
  const declId = new Map();
  // Les déclarations remplacées/rejetées d'abord (contrainte d'unicité des actives).
  const statusOf = (id) => {
    const dec = decisions[id]?.statut;
    if (dec === 'rejetee') return 'rejected';
    if (replacedBy.has(id)) return 'superseded';
    if (dec === 'validee' || dec === 'payee') return 'validated';
    return 'submitted';
  };
  const order = { rejected: 0, superseded: 1, validated: 2, submitted: 3 };
  decls.sort((a, b) => order[statusOf(a[0])] - order[statusOf(b[0])]);
  const legacyKeys = ['solde', 'soldePreuve', 'bonus', 'mecenat', 'compensation', 'taxeVehicules', 'modifs', 'saisiPar', 'depotAt', 'createdAt',
    'modifieLe', 'bareme', 'tauxIS', 'tauxCot', 'remplace', 'entrepriseNom', 'sansActivite'];
  // Remise à zéro fiscale : les semaines antérieures ne sont pas recréées.
  const resetFrom: string | null = (await q("select private.setting('fiscal.reset') ->> 'from' as p")).rows[0]?.p ?? null;
  const skippedDecl = new Set<string>();
  for (const [legacyId, d] of decls) {
    if (resetFrom && String(d.periode) < resetFrom) { skippedDecl.add(legacyId); count('tax_declarations_avant_remise_a_zero', false); continue; }
    const cid = companyId.get(d.entrepriseId);
    if (!cid) {
      report.unmapped.push({ collection: 'declarations', id: legacyId, entrepriseNom: d.entrepriseNom, periode: d.periode,
        raison: 'Entreprise non identifiée (pas d\'entrepriseId) : correspondance à vérifier manuellement', conserve: 'legacy_records' });
      continue;
    }
    const status = statusOf(legacyId);
    const legacy = Object.fromEntries(legacyKeys.filter((k) => k in d).map((k) => [k, d[k]]));
    const r = await q(`insert into public.tax_declarations(ref, legacy_id, company_id, period, version, status, rectificative, late, no_activity,
        ca, charges, masse, nb_salaries, resultat, impot_brut, impot, cotisations_brutes, cotisations, maj_pct, majoration, credit, total,
        taux_is, taux_cot, detail, salaries, exoneration, office, declarant_name, note, submitted_at, deadline, review_note, reviewed_at, legacy, created_at)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,
        private.period_deadline($4, $32), $33, $34, $35, $36)
      on conflict (legacy_id) do nothing returning id`,
      [`DF-${ref6(legacyId)}`, legacyId, cid, d.periode, d.rectificative ? 2 : 1, status, !!d.rectificative, !!d.enRetard, !!d.sansActivite,
        d.ca, d.charges, d.masse, d.nbSalaries ?? (d.salaries ?? []).length, d.resultat,
        d.exoneration?.impotBrut ?? d.impot, d.impot, d.exoneration?.cotisationsBrutes ?? d.cotisations, d.cotisations,
        d.majPct ?? 0, d.majoration ?? 0, d.credit ?? 0, d.total, d.tauxIS ?? null, d.tauxCot ?? null,
        json(d.detail ?? { is: [], cot: [], cotBase: 'individuel' }), json(d.salaries ?? []), json(d.exoneration), json(d.taxationOffice),
        d.declarant ?? 'Non renseigné', d.note || null, d.depotAt ?? d.createdAt, cfg.delaiJours ?? 2,
        decisions[legacyId]?.note || null, decisions[legacyId]?.at ?? null, json(legacy), d.createdAt]);
    count('tax_declarations', r.rowCount === 1);
    declId.set(legacyId, r.rowCount === 1 ? r.rows[0].id : (await q('select id from public.tax_declarations where legacy_id = $1', [legacyId])).rows[0].id);
    if (d.exoneration?.fin && d.exoneration?.sur) {
      const w = await q(`insert into public.company_exemption_windows(company_id, start_period, periods, degressive, rate_is, rate_cot, source, reason)
                         values ($1, private.period_add($2, -($3::int - 1)), $3, $4, $5, $6, 'import', 'Reconstituée depuis les déclarations importées')
                         on conflict (company_id, start_period) do nothing`,
        [cid, d.exoneration.fin, d.exoneration.sur, !!d.exoneration.degressif, cfg.exoIS, cfg.exoCot]);
      if (w.rowCount === 1) count('company_exemption_windows', true);
    }
    if (d.taxationOffice) warn('taxation_office', { declaration: `DF-${ref6(legacyId)}`, action: 'Montants estimés d\'office importés tels quels' });
  }
  // Liens de rectification
  for (const [legacyId, d] of decls) {
    if (d.remplace && declId.has(legacyId) && declId.has(d.remplace)) {
      await q('update public.tax_declarations set supersedes_id = $1 where id = $2 and supersedes_id is null', [declId.get(d.remplace), declId.get(legacyId)]);
    }
  }

  // 6. Bulletins (décisions validées/payées) et paiements -------------------
  for (const [legacyId, dec] of Object.entries(decisions)) {
    const did = declId.get(legacyId);
    if (!did && skippedDecl.has(legacyId)) continue;
    if (!did) { report.unmapped.push({ collection: 'decisions', id: legacyId, raison: 'Déclaration liée non importée', conserve: 'legacy_records' }); continue; }
    if (!['validee', 'payee'].includes(dec.statut)) continue;
    const status = dec.remplaceePar ? 'remplacee' : dec.statut === 'payee' ? 'payee' : 'a_payer';
    const r = await q(`insert into public.tax_assessments(ref, company_id, declaration_id, version, status, amount, issued_at, due_at, paid_at, snapshot, legacy)
        select $1, d.company_id, d.id, d.version, $2, $3, $4::timestamptz, $4::timestamptz + make_interval(days => $5), $6,
          jsonb_build_object('company', jsonb_build_object('id', c.id, 'code', c.code, 'name', c.name),
            'declaration', to_jsonb(d) - 'legacy', 'rules', null, 'issuedAt', $4::timestamptz, 'imported', true), $7
        from public.tax_declarations d join public.companies c on c.id = d.company_id
        where d.id = $8 and not exists (select 1 from public.tax_assessments a where a.ref = $1)`,
      [`BI-${ref6(legacyId)}`, status, dec.montant, dec.at, cfg.delaiPaiementJours ?? 2, dec.paidAt ?? null, json(dec), did]);
    count('tax_assessments', r.rowCount === 1);
    if (dec.statut === 'payee' && dec.paidAt && dec.montant > 0) {
      const p = await q(`insert into public.company_payments(company_id, assessment_id, amount, paid_at, recorded_by_name, idempotency_key, note)
          select company_id, id, $1, $2, $3, $4, 'Import de la sauvegarde' from public.tax_assessments where ref = $5
          on conflict (idempotency_key) do nothing`, [dec.montant, dec.paidAt, dec.paidByNom ?? null, `legacy-decision-${legacyId}`, `BI-${ref6(legacyId)}`]);
      count('company_payments', p.rowCount === 1);
    }
  }

  // 7. Pénalités ----------------------------------------------------------
  for (const [legacyId, p] of Object.entries(C.penalites ?? {})) {
    if (p.declId && skippedDecl.has(p.declId)) continue;
    const cid = companyId.get(p.entrepriseId);
    if (!cid) { report.unmapped.push({ collection: 'penalites', id: legacyId, raison: 'Entreprise inconnue', conserve: 'legacy_records' }); continue; }
    const kind = ['convocation', 'majoration'].includes(p.type) ? p.type : 'retard';
    const status = p.statut === 'payee' ? 'payee' : p.statut === 'annulee' ? 'annulee' : 'due';
    const r = await q(`insert into public.company_penalties(company_id, declaration_id, kind, amount, reason, status, created_at, paid_at, legacy)
        select $1, $2, $3, $4, $5, $6, $7, $8, $9 where not exists (select 1 from public.company_penalties where legacy ->> 'legacyId' = $10)`,
      [cid, p.declId ? declId.get(p.declId) ?? null : null, kind, p.montant, p.motif, status, p.createdAt, p.paidAt ?? null, json({ ...p, legacyId }), legacyId]);
    count('company_penalties', r.rowCount === 1);
    if (status === 'payee' && p.paidAt) {
      await q(`insert into public.company_payments(company_id, penalty_id, amount, paid_at, recorded_by_name, idempotency_key, note)
          select company_id, id, amount, $1, $2, $3, 'Import de la sauvegarde' from public.company_penalties where legacy ->> 'legacyId' = $4
          on conflict (idempotency_key) do nothing`, [p.paidAt, p.paidByNom ?? null, `legacy-penalty-${legacyId}`, legacyId]);
    }
  }

  // 8. Ressources humaines : agents, contrats, absences, sanctions ---------
  const isoDay = (s) => (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null);
  const validBirth = (s) => { const d = isoDay(s); return d && d >= '1900-01-01' && d <= new Date().toISOString().slice(0, 10) ? d : null; };
  const frDate = (s) => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s ?? ''); return m ? validBirth(`${m[3]}-${m[2]}-${m[1]}`) : null; };
  const splitName = (full) => {
    const t = full.trim().split(/\s+/);
    let i = t.length; while (i > 1 && t[i - 1] === t[i - 1].toUpperCase() && /\p{L}/u.test(t[i - 1])) i--;
    return i < t.length ? { first: t.slice(0, i).join(' '), last: t.slice(i).join(' ') } : { first: t[0], last: t.slice(1).join(' ') || t[0] };
  };
  const phoneOk = (s) => (s && /^\+?[0-9 .-]{6,20}$/.test(s.trim()) ? s.trim() : null);
  const mailOk = (s) => (s && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s.trim()) ? s.trim().toLowerCase() : null);
  const gradeId = new Map((await q('select id, name from public.grades')).rows.map((r) => [r.name, r.id]));
  const normSvc = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const svcRows = (await q('select id, name from public.services')).rows;
  const serviceId = (name) => (name ? svcRows.find((x) => normSvc(x.name) === normSvc(name))?.id ?? null : null);
  const contractsByFid = new Map();
  for (const c of Object.values(C.contratsTravail ?? {})) {
    if (!contractsByFid.has(c.fid) || contractsByFid.get(c.fid).at < c.at) contractsByFid.set(c.fid, c);
  }
  const agentId = new Map();
  for (const [fid, f] of Object.entries(C.fonctionnaires ?? {})) {
    if (!/^[0-9]{5,25}$/.test(f.discordId ?? '')) { report.unmapped.push({ collection: 'fonctionnaires', id: fid, nom: f.nom, raison: 'Identifiant Discord manquant', conserve: 'legacy_records' }); continue; }
    const c = contractsByFid.get(fid) ?? {};
    const n = splitName(f.nom);
    if (c.naissance && !validBirth(c.naissance)) warn('date_naissance_invalide', { agent: f.nom, valeur: c.naissance, action: 'Non reprise : à corriger sur la fiche' });
    const r = await q(`insert into public.agents(legacy_id, discord_id, last_name, first_name, birth_date, phone, address, email, grade_id, service_id, position,
        arrival_date, start_date, departure_date, departure_reason, notes, created_at)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) on conflict do nothing returning id`,
      [fid, f.discordId, n.last, n.first, validBirth(c.naissance), phoneOk(c.telephone), c.adresse?.trim() || null, mailOk(c.email), gradeId.get(f.grade) ?? null,
        serviceId(c.service), c.poste ?? null, isoDay(f.at), isoDay(c.priseFonctions), f.actif === false ? isoDay(f.retireLe ?? f.modifieLe) : null,
        f.actif === false ? 'Fonctionnaire retiré (ancienne application)' : null,
        [f.note, f.essai?.statut ? `Période d'essai : ${f.essai.statut} (${f.essai.par ?? ''})` : null].filter(Boolean).join('\n') || null, f.at]);
    count('agents', r.rowCount === 1);
    const id = r.rowCount === 1 ? r.rows[0].id
      : (await q('update public.agents set legacy_id = coalesce(legacy_id, $1) where legacy_id = $1 or discord_id = $2 returning id', [fid, f.discordId])).rows[0]?.id;
    if (id) agentId.set(fid, id);
    if (r.rowCount === 1) {
      await q(`insert into public.agent_history(agent_id, action, changes, reason, actor_name, at) values ($1, 'creation', $2, 'Import de la sauvegarde', $3, $4)`,
        [id, json({ nom: f.nom, grade: f.grade }), f.byNom ?? null, f.at]);
      warn('nom_decoupe', { origine: f.nom, prenom: n.first, nom: n.last, action: 'Vérifier le découpage prénom / nom sur la fiche' });
    }
  }
  // Liaison avec les comptes existants
  for (const id of agentId.values()) await q('select private.link_agent($1)', [id]);

  const tpl1 = (await q('select articles from public.contract_template_versions where version = 1')).rows[0]?.articles ?? [];
  const keep = ['nom', 'type', 'poste', 'service', 'superieur', 'taux', 'heures', 'essai', 'horaires', 'priseFonctions', 'fin', 'adresse', 'naissance', 'discordId', 'email', 'telephone', 'byNom'];
  for (const [cid, c] of Object.entries(C.contratsTravail ?? {})) {
    const aid = agentId.get(c.fid);
    if (!aid) { report.unmapped.push({ collection: 'contratsTravail', id: cid, raison: 'Agent non importé', conserve: 'legacy_records' }); continue; }
    const status = c.statut === 'signe' ? 'signe' : c.statut === 'a_signer' ? 'a_signer' : 'brouillon';
    const r = await q(`insert into public.contracts(ref, legacy_id, agent_id, kind, status, requires_countersign, current_version, created_at)
      values ($1, $2, $3, 'contrat', $4, true, 1, $5) on conflict do nothing returning id`, [c.ref, cid, aid, status, c.at]);
    count('contracts', r.rowCount === 1);
    if (r.rowCount !== 1) continue;
    const data = Object.fromEntries(keep.filter((k) => c[k] !== undefined && c[k] !== '').map((k) => [k, c[k]]));
    const template = { fields: c.modele ?? {}, articles: tpl1 };
    const v = await q(`insert into public.contract_versions(contract_id, version, data, template, template_version, content_hash, sent_at, created_at)
      values ($1, 1, $2, $3, 1, private.contract_hash($2, $3), $4, $4) returning id, content_hash`, [r.rows[0].id, json(data), json(template), c.at]);
    if (c.salarieSigneLe) {
      await q(`insert into public.contract_signatures(contract_id, version_id, role, discord_id, rp_name, signer_quality, content_hash, signed_at, legacy)
        values ($1, $2, 'agent', $3, $4, $5, $6, $7, true)`, [r.rows[0].id, v.rows[0].id, c.discordId, c.signatureNom ?? c.nom,
        c.signeParAgent ? 'Agent (signé depuis son espace)' : `Agent (enregistré par ${c.signeEnregistrePar ?? 'les RH'})`, v.rows[0].content_hash,
        c.signeA ?? `${isoDay(c.salarieSigneLe)}T12:00:00Z`]);
    }
    if (status === 'signe' && c.signeLe) {
      await q(`insert into public.contract_signatures(contract_id, version_id, role, discord_id, rp_name, signer_quality, content_hash, signed_at, legacy)
        values ($1, $2, 'prefecture', '000000000000000000', $3, 'Pour la Préfecture (signature importée)', $4, $5, true)`,
        [r.rows[0].id, v.rows[0].id, c.modele?.byNom ?? c.byNom ?? 'Préfecture', v.rows[0].content_hash, `${isoDay(c.signeLe)}T12:00:00Z`]);
    }
  }
  warn('signatures_prefecture_importees', { action: 'Signatures Préfecture de l\'ancienne application sans identifiant Discord : enregistrées avec l\'identifiant 000000000000000000 et marquées « importée »' });

  for (const [aid0, a] of Object.entries(C.absences ?? {})) {
    const aid = agentId.get(a.fid); if (!aid) continue;
    const status = a.statut === 'annulee' ? 'annulee' : a.statut === 'prise_en_compte' ? 'validee' : 'declaree';
    const r = await q(`insert into public.hr_absences(legacy_id, agent_id, starts_on, ends_on, reason, origin, status, created_by_name, created_at, decided_by_name, decided_at, decision_note)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) on conflict do nothing`,
      [aid0, aid, a.du, a.au < a.du ? a.du : a.au, a.motif, a.sanction ? 'sanction' : a.par === 'equipe' ? 'rh' : 'agent', status, a.auteur ?? null, a.at,
        a.annuleePar ?? a.priseEnComptePar ?? null, a.annuleeLe ?? a.priseEnCompteLe ?? null, a.annuleePar ? 'Annulée (ancienne application)' : null]);
    count('hr_absences', r.rowCount === 1);
  }
  for (const [sid, s0] of Object.entries(C.sanctions ?? {})) {
    const aid = agentId.get(s0.fid); if (!aid) continue;
    const kinds = ['avertissement', 'blame', 'exclusion', 'retrogradation', 'licenciement'];
    const r = await q(`insert into public.hr_sanctions(ref, legacy_id, agent_id, kind, facts_on, reason, starts_on, ends_on, amount, status, agent_observations, decided_by_name, created_at, legacy)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) on conflict do nothing returning id`,
      [s0.ref, sid, aid, kinds.includes(s0.type) ? s0.type : 'autre', isoDay(s0.faits), s0.motif, isoDay(s0.du), isoDay(s0.au), s0.montant ?? null,
        s0.statut === 'annulee' ? 'annulee' : s0.statut === 'levee' ? 'terminee' : 'notifiee', s0.observations || null, s0.byNom, s0.at, json(s0)]);
    count('hr_sanctions', r.rowCount === 1);
    if (r.rowCount === 1 && s0.finLe) await q(`insert into public.hr_sanction_events(sanction_id, action, to_status, note, actor_name, at) values ($1, 'decision', $2, $3, $4, $5)`,
      [r.rows[0].id, s0.statut === 'annulee' ? 'annulee' : 'terminee', s0.finMotif || 'Clôture (ancienne application)', s0.finPar ?? null, s0.finLe]);
  }

  // 9. Heures et bulletins de paie (instantanés des paies versées) ---------
  const agentInfo = new Map((await q(`select a.id, a.matricule, a.discord_id, g.name as grade, s.name as service, a.first_name || ' ' || upper(a.last_name) as nom
    from public.agents a left join public.grades g on g.id = a.grade_id left join public.services s on s.id = a.service_id`)).rows.map((r) => [r.id, r]));
  for (const [week, p] of Object.entries(C.payes ?? {})) {
    for (const [fid, h] of Object.entries(p.saisie ?? {})) {
      const aid = agentId.get(fid); if (!aid || h.heures == null) continue;
      const r = await q(`insert into public.pay_hours(agent_id, period, hours, note, entered_by_name, updated_at) values ($1,$2,$3,$4,$5,$6) on conflict do nothing`,
        [aid, week, Math.min(h.heures, 168), h.note || null, h.parNom ?? null, h.le ?? p.at]);
      count('pay_hours', r.rowCount === 1);
    }
    const monday = (await q('select private.period_monday($1) as d', [week])).rows[0].d;
    for (const l of p.lignes ?? []) {
      const aid = agentId.get(l.fid); if (!aid) continue;
      const info = agentInfo.get(aid);
      const retenue = l.retenue ?? 0;
      const snapshot = { heures: l.heures, heuresPayees: l.heuresPayees ?? l.heures, plafondHeures: p.bareme?.plafondHeures ?? null, taux: l.taux,
        tauxSource: `grade ${l.grade} (ancienne application)`, salaire: l.salaire ?? l.brut, prime: l.prime ?? 0, primeNom: l.primeNom ?? '', bonus: 0, bonusMotif: null,
        retenueMotif: null, retenues: retenue > 0 ? [{ nom: 'Retenue', montant: retenue }] : [], totalRetenues: retenue, brut: l.brut, plafonne: !!l.plafonne,
        payeMax: p.bareme?.payeMax ?? null, regles: null, coefBudgetaire: p.coef, verse: l.verse, designation: l.designation ?? null,
        agent: { nom: info.nom, matricule: info.matricule, discordId: info.discord_id, grade: l.grade ?? info.grade, service: info.service },
        periode: week, debut: monday, fin: new Date(new Date(monday).getTime() + 6 * 86400000).toISOString().slice(0, 10) };
      const ref = `BP-${(await sha1Hex(`${week}:${l.fid}`)).slice(0, 6).toUpperCase()}`;
      const r = await q(`insert into public.payslips(ref, legacy_id, agent_id, period, status, amount, snapshot, validated_by_name, validated_at, paid_by_name, paid_at, pdf_status, created_at)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'pending',$9) on conflict do nothing`,
        [ref, `${week}:${l.fid}`, aid, week, p.statut === 'versee' ? 'paye' : 'valide', l.verse ?? l.brut, json(snapshot), p.verseeParNom ?? null, p.at,
          p.statut === 'versee' ? p.verseeParNom ?? null : null, p.statut === 'versee' ? p.verseeLe ?? p.at : null]);
      count('payslips', r.rowCount === 1);
    }
    if (p.coef !== 1) warn('coefficient_budgetaire', { semaine: week, coef: p.coef, action: 'Montants versés conservés tels quels (coefficient budgétaire de l\'ancienne application, non repris comme règle)' });
  }

  // 10. Disponibilités ---------------------------------------------------------
  for (const [k, dsp] of Object.entries(C.rh ?? {})) {
    if (!k.startsWith('dispo-')) continue;
    const aid = agentId.get(dsp.fid); if (!aid) continue;
    const r = await q(`insert into public.availability_settings(agent_id, accepting, slot_minutes, note, legacy_id) values ($1, true, 30, $2, $3) on conflict do nothing`, [aid, dsp.note || null, k]);
    count('availability_settings', r.rowCount === 1);
    if (r.rowCount === 1) for (const h of dsp.hebdo ?? []) {
      if (h.de && h.a && h.de !== h.a) await q('insert into public.availability_slots(agent_id, weekday, start_time, end_time) values ($1,$2,$3,$4)', [aid, h.j, h.de, h.a]);
    }
  }

  // 11. Sécurité : visiteurs attendus, registre et objets, signalements, rapports
  for (const [eid, e] of Object.entries(C.securiteAttendus ?? {})) {
    const r = await q(`insert into public.expected_visitors(legacy_id, visitor_last_name, expected_at, host_name, authorized_reason, status, updated_at)
      values ($1,$2,$3,$4,$5,$6,$7) on conflict do nothing`, [eid, e.nom, e.date, e.hote, e.objet, ['attendu', 'arrive', 'absent', 'annule'].includes(e.statut) ? e.statut : 'attendu', e.modifieLe ?? e.at]);
    count('expected_visitors', r.rowCount === 1);
  }
  for (const [eid, e] of Object.entries(C.securiteEntrees ?? {})) {
    const n = splitName(e.nom);
    const vr = await q(`insert into public.visitors(ref, legacy_id, last_name, first_name, birth_date, quality, created_at) values ($1,$2,$3,$4,$5,$6,$7) on conflict do nothing returning id`,
      [`VIS-${eid.slice(-6).toUpperCase()}`, eid, n.last, n.first, frDate(e.naissance), e.qualite || null, e.at]);
    count('visitors', vr.rowCount === 1);
    if (vr.rowCount !== 1) continue;
    const vis = await q(`insert into public.visits(ref, legacy_id, visitor_id, kind, status, last_name, first_name, birth_date, quality, reason, arrived_at, registered_by_name, notes,
        departed_at, departed_by_name, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$11) returning id`,
      [`ENT-${eid.slice(-6).toUpperCase()}`, eid, vr.rows[0].id, e.motif === 'rdv' ? 'rendez_vous' : 'spontane', e.sortie ? 'sorti' : 'present', n.last, n.first,
        frDate(e.naissance), e.qualite || null, [e.visite, e.precision].filter(Boolean).join(' — ') || e.motif, e.arrivee, e.agent ?? null,
        [e.note, e.piece ? `Pièce : ${e.piece}${e.pieceVue ? ' (vue)' : ''}` : null, e.numero ? `Numéro : ${e.numero}` : null].filter(Boolean).join('\n') || null,
        e.sortie || null, e.sortiePar ?? null]);
    count('visits', true);
    for (const [i, it] of (e.consigne ?? []).entries()) {
      await q(`insert into public.visit_items(visit_id, receipt, item_type, description, quantity, status, deposited_at, deposited_by_name, returned_at, returned_by_name)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [vis.rows[0].id, `CSG-${eid.slice(-5).toUpperCase()}${i + 1}`, it.type || 'Objet', it.desc || 'Non décrit', Math.max(1, it.n ?? 1),
        e.consigneRendue ? 'restitue' : 'consigne', e.arrivee, e.agent ?? null, e.consigneRendue?.at ?? null, e.consigneRendue?.par ?? null]);
      count('visit_items', true);
    }
  }
  for (const [sid, s0] of Object.entries(C.securiteSignalements ?? {})) {
    const n = splitName(s0.nom);
    const expired = s0.jusquau && s0.jusquau < new Date().toISOString().slice(0, 10);
    const r = await q(`insert into public.watchlist_entries(ref, legacy_id, last_name, first_name, birth_date, level, reason, instructions, status, valid_until, created_by_name, created_at, validated_at, closed_at, close_reason)
      values ($1,$2,$3,$4,$5,'actif',$6,$7,$8,$9,$10,$11,$11,$12,$13) on conflict do nothing`,
      [`SIG-${sid.slice(-6).toUpperCase()}`, sid, n.last, n.first, frDate(s0.naissance), s0.consigne || s0.motif, s0.consigne || null,
        !s0.actif ? 'leve' : expired ? 'expire' : 'actif', isoDay(s0.jusquau), s0.agent ?? null, s0.at, !s0.actif || expired ? s0.modifieLe ?? s0.at : null,
        !s0.actif ? 'Levé (ancienne application)' : expired ? 'Date de fin atteinte' : null]);
    count('watchlist_entries', r.rowCount === 1);
  }
  for (const [rid, r0] of Object.entries(C.securiteRapports ?? {})) {
    const r = await q(`insert into public.security_incidents(ref, legacy_id, kind, title, description, status, resolution, created_by_name, created_at, closed_at)
      values ($1,$2,$3,$4,$5,'clos',$6,$7,$8,$9) on conflict do nothing`,
      [`INC-${rid.slice(-6).toUpperCase()}`, rid, r0.type === 'incident' ? 'comportement' : 'autre', `${r0.titre} (${r0.type})`,
        [r0.recit, r0.personnes ? `Personnes : ${r0.personnes}` : null, r0.lieu ? `Lieu : ${r0.lieu}` : null].filter(Boolean).join('\n') || r0.titre,
        `Rapport lu par ${r0.luPar ?? '—'} (import)`, r0.agent ?? null, r0.date ?? r0.at, r0.luLe ?? null]);
    count('security_incidents', r.rowCount === 1);
  }

  // 12. Notes de service et arrêtés → bibliothèque (texte conservé en description)
  for (const [nid, n0] of Object.entries(C.notesService ?? {})) {
    const r = await q(`insert into public.documents(ref, legacy_id, title, category, description, visibility, status, pinned, created_by_name, created_at, archived_at, archive_reason)
      values ($1,$2,$3,'note_service',$4,'tous',$5,$6,$7,$8,$9,$10) on conflict do nothing`,
      [`DOC-${nid.slice(-6).toUpperCase()}`, nid, n0.titre, n0.texte, n0.retiree ? 'archive' : 'actif', !!n0.epinglee, n0.auteur ?? null, n0.at, n0.retireeLe ?? null, n0.retiree ? 'Retirée (ancienne application)' : null]);
    count('documents', r.rowCount === 1);
  }
  for (const [aid0, a0] of Object.entries(C.arretes ?? {})) {
    const body = [a0.objet, ...(a0.visas ?? []).map((v) => `Vu ${typeof v === 'string' ? v : JSON.stringify(v)}`), ...(a0.considerants ?? []).map((v) => `Considérant ${typeof v === 'string' ? v : JSON.stringify(v)}`),
      ...(a0.articles ?? []).map((v, i) => `Article ${i + 1} : ${typeof v === 'string' ? v : v.texte ?? JSON.stringify(v)}`)].join('\n');
    const r = await q(`insert into public.documents(ref, legacy_id, title, category, description, visibility, status, created_by_name, created_at)
      values ($1,$2,$3,'arrete',$4,'tous','actif',$5,$6) on conflict do nothing`,
      [`DOC-${aid0.slice(-6).toUpperCase()}`, aid0, `Arrêté n°${a0.numero}/${a0.annee} — ${a0.objet}`.slice(0, 200), body, a0.byNom ?? null, a0.createdAt ?? a0.publieLe]);
    count('documents', r.rowCount === 1);
  }

  // 12 bis. Budget des services publics ---------------------------------------
  // Comptes (un par service de config.services), rôle Discord à mentionner,
  // solde du Trésor (compte Préfecture), enveloppe du dernier mois par service
  // (non répartie), demandes de moyens et décisions (arbitrages).
  const hasBudget = (await q("select to_regclass('public.budget_accounts') is not null as ok")).rows[0]?.ok;
  if (hasBudget) {
    const roleOf = (name: string) => (/^<@&(\d{5,25})>$/.exec(cfg.servicesMentions?.[name] ?? '') ?? [])[1] ?? null;
    const accountId = new Map<string, string>();
    const pref = (await q("select id, name from public.budget_accounts where kind = 'prefecture'")).rows[0];
    for (const [i, name] of (cfg.services ?? []).entries()) {
      if (name === 'Préfecture' || name === pref?.name) {
        accountId.set(name, pref.id);
        await q('update public.budget_accounts set discord_role_id = coalesce(discord_role_id, $2) where id = $1', [pref.id, roleOf(name)]);
        continue;
      }
      const r = await q(`insert into public.budget_accounts(code, name, kind, discord_role_id, sort_order) values ($1, $2, 'service', $3, $4)
        on conflict do nothing returning id`, [slug(name) || `service-${i}`, name, roleOf(name), 10 + i]);
      count('budget_accounts', r.rowCount === 1);
      accountId.set(name, r.rowCount === 1 ? r.rows[0].id : (await q('select id from public.budget_accounts where name = $1', [name])).rows[0]?.id);
    }
    const once = async (account: string, ref: string, amount: number, label: string, on: string | null) => {
      if (!account || !amount) return;
      const exists = await q('select 1 from public.budget_movements where account_id = $1 and ref = $2', [account, ref]);
      if (exists.rowCount) { count('budget_movements', false); return; }
      await q(`insert into public.budget_movements(account_id, amount, kind, label, ref, effective_on, created_by_name)
        values ($1, $2, 'import', $3, $4, coalesce($5::date, current_date), 'Import de la sauvegarde')`, [account, amount, label, ref, on]);
      count('budget_movements', true);
    };
    const solde = Object.values(C.soldesTresor ?? {}).sort((a: any, b: any) => String(b.at).localeCompare(String(a.at)))[0] as any;
    if (solde && pref) await once(pref.id, 'IMPORT-TRESOR', solde.montant, `Solde du Trésor au ${String(solde.at).slice(0, 10)} (sauvegarde)`, String(solde.at).slice(0, 10));
    const months = Object.keys(cfg.enveloppesMois ?? {}).sort();
    const lastMonth = months[months.length - 1];
    if (lastMonth) {
      for (const [name, amount] of Object.entries(cfg.enveloppesMois[lastMonth] as Record<string, number>)) {
        const acc = accountId.get(name);
        if (!acc || acc === pref?.id) continue;
        await once(acc, `IMPORT-ENV-${lastMonth}`, amount, `Enveloppe ${lastMonth} (sauvegarde)`, `${lastMonth}-01`);
      }
      warn('budget_enveloppes', { mois: lastMonth, action: 'Enveloppes du dernier mois reprises en « non réparti », diminuées des demandes accordées ce mois-ci : à répartir (Salaires / Moyens) et à vérifier' });
    }
    const nature = (n: string) => (['equipement', 'vehicule', 'salaires', 'autre'].includes(n) ? n : 'autre');
    const urgency = (u: string) => (u === 'urgente' ? 'urgente' : u === 'prioritaire' ? 'prioritaire' : 'normale');
    for (const [rid, d] of Object.entries(C.demandes ?? {}) as [string, any][]) {
      const acc = accountId.get(d.service);
      if (!acc) { report.unmapped.push({ collection: 'demandes', id: rid, raison: `Service inconnu : ${d.service}`, conserve: 'legacy_records' }); continue; }
      const a = (C.arbitrages ?? {})[rid];
      const lines = (d.lignes ?? []).map((l: any) => ({ designation: String(l.designation ?? 'Article').slice(0, 120), quantite: Math.max(1, Math.round(Number(l.quantite) || 1)), prixUnitaire: Math.max(0, Math.round(Number(l.prixUnitaire) || 0)) }));
      if (lines.length === 0) lines.push({ designation: d.objet || 'Demande', quantite: 1, prixUnitaire: Math.max(0, Math.round(Number(d.montant) || 0)) });
      const amount = lines.reduce((s: number, l: any) => s + l.quantite * l.prixUnitaire, 0);
      const status = a ? (['accordee', 'partielle', 'refusee'].includes(a.statut) ? a.statut : 'recue') : 'recue';
      const decision = a ? (a.lignes ?? []).map((l: any) => ({ designation: l.designation, quantiteDemandee: Math.round(Number(l.quantiteDemandee ?? l.quantite) || 0), prixDemande: Math.round(Number(l.prixDemande ?? l.prixUnitaire) || 0),
        quantite: Math.round(Number(l.quantite) || 0), prixUnitaire: Math.round(Number(l.prixUnitaire) || 0), motif: l.motif || null })) : null;
      const objet = d.objet || (lines.length > 1 ? `${lines[0].designation} et ${lines.length - 1} autre(s) article(s)` : lines[0].designation);
      const r = await q(`insert into public.budget_requests(ref, legacy_id, account_id, requester_name, object, nature, urgency, justification, lines, amount, period, status,
          decision_lines, amount_granted, decision_comment, decided_at, created_at)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) on conflict do nothing returning id`,
        [`DM-${ref6(rid)}`, rid, acc, d.demandeur || d.service, objet, nature(d.nature), urgency(d.urgence), d.justification || null, json(lines), amount,
          /^\d{4}-\d{2}$/.test(d.periode ?? '') ? d.periode : String(d.recueAt ?? d.createdAt).slice(0, 7), status, json(decision),
          a ? Math.round(Number(a.montantAccorde) || 0) : null, a?.commentaire || null, a?.at ?? null, d.recueAt ?? d.createdAt]);
      count('budget_requests', r.rowCount === 1);
      // Demandes accordées du dernier mois : imputées sur l'enveloppe reprise.
      if (r.rowCount === 1 && a && lastMonth && d.periode === lastMonth && acc !== pref?.id && Number(a.montantAccorde) > 0) {
        await once(acc, `DM-${ref6(rid)}`, -Math.round(Number(a.montantAccorde)), `Demande DM-${ref6(rid)} — ${objet} (sauvegarde)`, String(a.at ?? '').slice(0, 10) || null);
      }
    }
  }

  // 13. Éléments signalés (non mappés vers un module métier) ------------------
  const photos = Object.entries(C).flatMap(([col, docs]) => Object.values(docs).flatMap((d) => (d?.photos ?? []).map(() => col)));
  if (photos.length) warn('photos_absentes', { nombre: photos.length, action: 'Fichiers non inclus dans la sauvegarde ; seules les métadonnées sont conservées' });
  const actors = new Set(Object.values(C).flatMap((docs) => Object.values(docs).flatMap((d) => [d?.by, d?.saisiPar]).filter((x) => /^[0-9a-f-]{36}$/.test(x ?? ''))));
  warn('auteurs_ancienne_application', { identifiants: [...actors], action: 'Comptes de l\'ancienne application sans identifiant Discord : conservés en texte, non convertis en comptes' });
  const notImported = {
    pointages: 'Pointages bruts : les heures retenues sont celles des paies (saisie hebdomadaire) importées',
    rappels: 'Rappels et régularisations de paie : montants inclus dans les paies importées',
    messagesAgents: 'Échanges équipe ↔ agent de l\'ancienne application (format sans conversation)',
    messagesEntreprises: 'Échanges avec les entreprises (diffusions) de l\'ancienne application',
    agenda: 'Événements internes (réunions, participants) : pas d\'équivalent « rendez-vous visiteur »',
    creneaux: 'Créneaux de permanence publics de l\'ancienne application',
    securiteControles: 'Contrôles d\'identité : pas de module dédié dans le cahier des charges',
    relances: 'Relances fiscales historiques', controles: 'Contrôles fiscaux historiques', convocations: 'Convocations historiques',
    transmissions: 'Transmissions au parquet', alertes: 'Alertes fiscales', depots: 'Accusés de dépôt', echeanciers: 'Échéanciers',
    attestations: 'Attestations', clotures: 'Clôtures',
  };
  const outOfScope = ['releves', 'prets', 'vehicules', 'contrats', 'conventions', 'catalogue', 'caisses'];
  for (const [col, why] of Object.entries(notImported)) if (Object.keys(C[col] ?? {}).length)
    report.unmapped.push({ collection: col, nombre: Object.keys(C[col]).length, raison: why, conserve: 'legacy_records (consultable, permission admin.legacy)' });
  for (const col of outOfScope) if (Object.keys(C[col] ?? {}).length)
    report.unmapped.push({ collection: col, nombre: Object.keys(C[col]).length, raison: 'Hors périmètre du cahier des charges : validation requise', conserve: 'legacy_records' });

  await q('update public.legacy_imports set report = $1, finished_at = now() where id = $2', [json(report), importId]);
  return report;
}
