#!/usr/bin/env node
// Import de la sauvegarde « guichet-fiscal-sauvegarde » vers Supabase (en ligne de commande).
//
//   DATABASE_URL=postgresql://... node scripts/import-backup.mjs <sauvegarde.json> [--dry-run] [--report rapport.json]
//
// Même logique que la page « Administration → Import de la sauvegarde » du site
// (supabase/functions/_shared/importBackup.ts) : reproductible, idempotent,
// transactionnel (tout ou rien) ; --dry-run exécute puis annule.
// DATABASE_URL est un secret de l'opérateur : jamais commité.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { importBackup } from '../supabase/functions/_shared/importBackup.ts';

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
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
const q = (text, params) => client.query(text, params);
let report = null;
try {
  await q('begin');
  await q("set local app.import = 'on'");
  await q("set local app.audit_reason = 'Import de la sauvegarde'");
  report = await importBackup(backup, { fileName: file.split('/').pop(), sha256, q });
  if (dryRun) { await q('rollback'); console.log('Simulation (--dry-run) : transaction annulée.'); }
  else await q('commit');
} catch (e) {
  await q('rollback').catch(() => undefined);
  console.error('Import annulé :', e.message);
  process.exitCode = 1;
} finally {
  await client.end();
}

if (report) {
  if (reportFile) writeFileSync(reportFile, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ counts: report.counts, warnings: report.warnings.length, unmapped: report.unmapped.length }, null, 2));
}
