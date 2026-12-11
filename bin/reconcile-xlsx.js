#!/usr/bin/env node
'use strict';

const {
  readReconciliation,
  rowsToArray,
  auditReconciliation,
  calendarText,
} = require("../lib/reconcile-xlsx");

function parseArguments(argv) {
  const options = { file: "", json: false, allColumns: false, strict: false };
  for (let index = 2; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--json") options.json = true;
    else if (argument === "--all-columns") options.allColumns = true;
    else if (argument === "--strict") options.strict = true;
    else if (argument === "--file") options.file = argv[++index];
    else if (!argument.startsWith("--") && !options.file) options.file = argument;
  }
  return options;
}

async function main() {
  const options = parseArguments(process.argv);
  if (!options.file) {
    process.stderr.write("Usage: reconcile-xlsx <workbook.xlsx> [--json] [--all-columns] [--strict]\n");
    process.exit(2);
  }

  const book = await readReconciliation(
    options.file,
    options.allColumns ? {} : { projection: ["单号", "日期"] }
  );
  const sheet = book.sheets.find((item) => item.name === "对账明细") || book.sheets[0];
  const rows = rowsToArray(sheet);
  const audit = auditReconciliation(book, { rows });
  const sampleCount = Math.min(5, rows.length - 1);
  const firstIds = [];
  const dateSamples = [];
  for (let index = 1; index <= sampleCount; index += 1) {
    firstIds.push(calendarText(rows[index][book.idColumn]));
    dateSamples.push(calendarText(rows[index][book.dateColumn]));
  }

  const report = {
    file: options.file,
    bytes: book.bytes,
    timezone: process.env.TZ || process.env.TZ || "",
    sheets: book.sheets.map((item) => ({
      name: item.name,
      rows: item.rows.length,
      merges: item.merges.length,
      mergeFilledCells: item.mergeFill ? item.mergeFill.filledCells : 0,
    })),
    idColumn: book.idColumn,
    dateColumn: book.dateColumn,
    firstIds,
    dateSamples,
    audit: {
      ok: audit.ok,
      errors: audit.errors,
      idDistinct: audit.checks.idDistinct,
      serialDateCount: audit.checks.serialDateCount,
      specialDates: audit.checks.specialDates,
      mergeCellCount: audit.checks.mergeCellCount,
      emptyMergeCellCount: audit.checks.emptyMergeCellCount,
    },
  };

  if (options.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(
      [
        `file=${report.file}`,
        `bytes=${report.bytes}`,
        `sheets=${report.sheets.map((item) => `${item.name}:${item.rows}r/${item.merges}m`).join(",")}`,
        `idColumn=${report.idColumn} dateColumn=${report.dateColumn}`,
        `firstIds=${firstIds.join(",")}`,
        `dateSamples=${dateSamples.join(",")}`,
        `specialDates=${audit.checks.specialDates.map((item) => item.text).join(",")}`,
        `mergeCells=${audit.checks.mergeCellCount} empty=${audit.checks.emptyMergeCellCount}`,
        `auditOk=${audit.ok}`,
      ].join("\n") + "\n"
    );
  }

  if (options.strict && !audit.ok) process.exitCode = 2;
}

main().catch((error) => {
  process.stderr.write(`${error && error.stack ? error.stack : error}\n`);
  process.exit(1);
});
