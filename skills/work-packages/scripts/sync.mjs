#!/usr/bin/env node
// Write evidence-derived work-package statuses back to .ratchet/work-packages.yaml
// and move fully completed lanes to .ratchet/archive/work-packages-<lane>.yaml.
//
// Usage: node sync.mjs [--dry-run] [repository directory]
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { findRatchetDir, loadDerivedLedger } from '../../../hooks/session-start.mjs';

const ARCHIVE_HEADER = [
  '# Completed work-package lane archived by the work-packages sync.',
  '# The SessionStart hook never reads .ratchet/archive/.',
  'work_packages:',
];

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function flowLineIndex(lines, id) {
  const idRe = new RegExp(`\\bid:\\s*["']?${escapeRegExp(id)}["']?\\s*[,}]`);
  return lines.findIndex((line) => /^\s*-\s*\{/.test(line) && idRe.test(line));
}

function setStatus(line, status) {
  return line.replace(/(\bstatus:\s*)["']?[\w?]+["']?/, `$1${status}`);
}

function dropDependencies(line, archivedIds) {
  return line.replace(/(\bdepends_on:\s*\[)([^\]]*)(\])/, (_, open, inner, close) => {
    const kept = inner
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item && !archivedIds.has(item.replace(/^["']|["']$/g, '')));
    return `${open}${kept.join(', ')}${close}`;
  });
}

function laneFileName(lane) {
  return `work-packages-${lane.replace(/[^\w.-]+/g, '-')}.yaml`;
}

/**
 * Compute and optionally apply the sync. Returns a report of what changed.
 */
export async function syncLedger(ratchetDir, options = {}) {
  const dryRun = options.dryRun ?? false;
  const { yamlText, workPackages } = await loadDerivedLedger(ratchetDir, {
    env: options.env,
    now: options.now,
    useCache: false,
  });
  const lines = yamlText.split('\n');
  const report = { updated: [], stale: [], archived: [], skipped: [] };

  for (const wp of workPackages) {
    if (wp.derived === 'merged') {
      const index = flowLineIndex(lines, wp.id);
      if (index === -1) {
        report.skipped.push(`${wp.id}: not a one-line flow mapping; update it by hand`);
        continue;
      }
      lines[index] = setStatus(lines[index], 'done');
      report.updated.push(`${wp.id}: ${wp.status} -> done (${wp.ref} merged)`);
    } else if (wp.effectiveStatus === 'stale?') {
      report.stale.push(`${wp.id}: ${wp.staleReason} (left as ${wp.status}; confirm by hand)`);
    }
  }

  const finalStatus = new Map(
    workPackages.map((wp) => [wp.id, wp.derived === 'merged' ? 'done' : wp.status])
  );
  const lanes = new Map();
  for (const wp of workPackages) {
    if (!lanes.has(wp.lane)) lanes.set(wp.lane, []);
    lanes.get(wp.lane).push(wp);
  }

  const archiveDir = path.join(ratchetDir, 'archive');
  const archivedIds = new Set();
  const removeIndexes = new Set();
  const archiveWrites = [];
  for (const [lane, packages] of lanes) {
    if (!packages.every((wp) => finalStatus.get(wp.id) === 'done')) continue;
    const indexes = packages.map((wp) => flowLineIndex(lines, wp.id));
    if (indexes.includes(-1)) {
      report.skipped.push(`lane ${lane}: has entries that are not one-line flow mappings; not archived`);
      continue;
    }
    const archivePath = path.join(archiveDir, laneFileName(lane));
    archiveWrites.push({ archivePath, entries: indexes.map((i) => lines[i]) });
    for (const index of indexes) removeIndexes.add(index);
    for (const wp of packages) archivedIds.add(wp.id);
    report.archived.push(
      `lane ${lane} (${packages.length} packages) -> ${path.relative(path.dirname(ratchetDir), archivePath)}`
    );
  }

  const remaining = lines
    .filter((_, index) => !removeIndexes.has(index))
    .map((line) => (archivedIds.size && /^\s*-\s*\{/.test(line) ? dropDependencies(line, archivedIds) : line));

  if (!dryRun && (report.updated.length || report.archived.length)) {
    for (const { archivePath, entries } of archiveWrites) {
      fs.mkdirSync(archiveDir, { recursive: true });
      const existing = fs.existsSync(archivePath)
        ? fs.readFileSync(archivePath, 'utf8').replace(/\n*$/, '\n')
        : `${ARCHIVE_HEADER.join('\n')}\n`;
      fs.writeFileSync(archivePath, `${existing}${entries.join('\n')}\n`);
    }
    fs.writeFileSync(path.join(ratchetDir, 'work-packages.yaml'), remaining.join('\n'));
  }
  return report;
}

function printReport(report, dryRun) {
  const sections = [
    ['Status updates', report.updated],
    ['Stale? (not changed)', report.stale],
    ['Archived lanes', report.archived],
    ['Skipped', report.skipped],
  ];
  const prefix = dryRun ? '[dry run] ' : '';
  let printed = false;
  for (const [title, items] of sections) {
    if (!items.length) continue;
    printed = true;
    console.log(`${prefix}${title}:`);
    for (const item of items) console.log(`  - ${item}`);
  }
  if (!printed) console.log(`${prefix}Ledger already matches PR and branch evidence.`);
}

const isMain =
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const target = args.find((arg) => !arg.startsWith('--')) || process.cwd();
  const ratchetDir = findRatchetDir(target);
  if (!ratchetDir) {
    console.error(`No .ratchet/work-packages.yaml found from ${path.resolve(target)}.`);
    process.exit(1);
  }
  printReport(await syncLedger(ratchetDir, { dryRun }), dryRun);
}
