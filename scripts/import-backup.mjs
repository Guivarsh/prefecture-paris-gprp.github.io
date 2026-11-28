#!/usr/bin/env node
// Import de la sauvegarde « guichet-fiscal-sauvegarde » vers Supabase.
//
//   DATABASE_URL=postgresql://... node scripts/import-backup.mjs <sauvegarde.json> [--dry-run] [--report rapport.json]
//
// - Reproductible et idempotent : chaque élément est identifié par son
//   identifiant d'origine (legacy_id) ; une relance n'insère aucun doublon et
//   n'écrase aucune donnée existante.
// - Transactionnel : tout ou rien. --dry-run exécute puis annule.
// - Rien n'est supprimé ni inventé : chaque document est conservé brut dans
//   legacy_records ; les éléments non mappables sont listés dans le rapport.
// - DATABASE_URL est un secret de l'opérateur : jamais commité.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
const dryRun = args.includes('--dry-run');
const reportIdx = args.indexOf('--report');
const reportFile = reportIdx >= 0 ? args[reportIdx + 1] : null;
if (!file || !process.env.DATABASE_URL) {
  console.error('Usage : DATABASE_URL=... node scripts/import-backup.mjs <sauvegarde.json> [--dry-run] [--report fichier.json]');
  process.exit(2);
}

const raw = readFileSync(file);
const sha256 = createHash('sha256').update(raw).digest('hex');
const backup = JSON.parse(raw.toString('utf8'));
if (backup.format !== 'guichet-fiscal-sauvegarde' || backup.version !== 1) {
  throw new Error(`Format non reconnu : ${backup.format} v${backup.version}`);
}
const C = backup.collections;
const report = { source: { file, sha256, exportedAt: backup.exportedAt, totaux: backup.totaux }, counts: {}, warnings: [], unmapped: [] };
const count = (key, inserted) => {
  report.counts[key] ??= { inserted: 0, alreadyPresent: 0 };
  report.counts[key][inserted ? 'inserted' : 'alreadyPresent']++;
};
const warn = (code, detail) => report.warnings.push({ code, ...detail });
const ref6 = (id) => id.slice(-6).toUpperCase();
const discordFromMention = (s) => (/^<@!?(\d{5,25})>$/.exec(s ?? '') ?? [])[1] ?? null;
const slug = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
// Les tableaux JS seraient convertis en tableaux PostgreSQL : pour les colonnes
// jsonb, on sérialise explicitement avec json().
const json = (v) => (v === undefined || v === null ? null : JSON.stringify(v));
const q = (text, params) => client.query(text, params);

try {
  await q('begin');
  await q("set local app.import = 'on'");
  await q("set local app.audit_reason = 'Import de la sauvegarde'");
  const imp = await q('insert into public.legacy_imports(source_file, source_exported_at, source_sha256, report) values ($1, $2, $3, $4) returning id',
    [file.split('/').pop(), backup.exportedAt, sha256, json({})]);
  const importId = imp.rows[0].id;

  // 1. Conservation brute de TOUS les documents -----------------------------
  for (const [collection, docs] of Object.entries(C)) {
    for (const [docId, data] of Object.entries(docs)) {
      const r = await q(`insert into public.legacy_records(collection, doc_id, data, import_id) values ($1, $2, $3, $4)
                         on conflict (collection, doc_id) do nothing`, [collection, docId, json(data), importId]);
      count(`legacy_records`, r.rowCount === 1);
    }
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
    if (e.semainesPassees) warn('semaines_dispensees', { entreprise: e.nom, semaines: Object.keys(e.semainesPassees),
      action: 'Conservées dans companies.legacy (pas de module « dispense » dans le cahier des charges)' });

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
  for (const [legacyId, d] of decls) {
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

  // 8. Éléments signalés (non mappés vers un module métier à ce stade) ------
  const photos = Object.entries(C).flatMap(([col, docs]) => Object.values(docs).flatMap((d) => (d?.photos ?? []).map(() => col)));
  if (photos.length) warn('photos_absentes', { nombre: photos.length, action: 'Fichiers non inclus dans la sauvegarde ; seules les métadonnées sont conservées' });
  const actors = new Set(Object.values(C).flatMap((docs) => Object.values(docs).flatMap((d) => [d?.by, d?.saisiPar]).filter((x) => /^[0-9a-f-]{36}$/.test(x ?? ''))));
  warn('auteurs_ancienne_application', { identifiants: [...actors], action: 'Comptes de l\'ancienne application sans identifiant Discord : conservés en texte, non convertis en comptes' });
  const pendingModules = ['fonctionnaires', 'contratsTravail', 'pointages', 'payes', 'rappels', 'absences', 'sanctions', 'messagesAgents', 'agenda', 'creneaux',
    'securiteEntrees', 'securiteControles', 'securiteSignalements', 'securiteAttendus', 'securiteRapports', 'notesService', 'arretes', 'messagesEntreprises',
    'relances', 'controles', 'convocations', 'transmissions', 'alertes', 'depots', 'echeanciers', 'attestations', 'clotures'];
  const outOfScope = ['releves', 'prets', 'vehicules', 'contrats', 'conventions', 'catalogue', 'demandes', 'arbitrages', 'soldesTresor', 'caisses'];
  for (const col of pendingModules) if (Object.keys(C[col] ?? {}).length)
    report.unmapped.push({ collection: col, nombre: Object.keys(C[col]).length, raison: 'Module en cours de développement : import dédié à venir', conserve: 'legacy_records' });
  for (const col of outOfScope) if (Object.keys(C[col] ?? {}).length)
    report.unmapped.push({ collection: col, nombre: Object.keys(C[col]).length, raison: 'Hors périmètre du cahier des charges : validation requise', conserve: 'legacy_records' });

  await q('update public.legacy_imports set report = $1, finished_at = now() where id = $2', [json(report), importId]);
  if (dryRun) { await q('rollback'); console.log('Simulation (--dry-run) : transaction annulée.'); }
  else await q('commit');
} catch (e) {
  await q('rollback').catch(() => undefined);
  console.error('Import annulé :', e.message);
  process.exitCode = 1;
} finally {
  await client.end();
}

if (reportFile) writeFileSync(reportFile, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ counts: report.counts, warnings: report.warnings.length, unmapped: report.unmapped.length }, null, 2));
