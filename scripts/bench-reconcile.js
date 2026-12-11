'use strict';

const fs = require("node:fs");
const { performance } = require("node:perf_hooks");
const {
  readReconciliation,
  rowsToArray,
  auditReconciliation,
} = require("../lib/reconcile-xlsx");
const { BASE_ORDER_NUMBER } = require("./generate-reconcile-fixture");

function parseArgs(argv) {
  const options = { file: "/tmp/feedback-reconcile/reconcile-200k.xlsx" };
  for (let index = 2; index < argv.length; index += 1) {
    if (argv[index] === "--file") options.file = argv[++index];
  }
  return options;
}

function peakRssMb() {
  const status = fs.readFileSync("/proc/self/status", "utf8");
  const match = status.match(/VmHWM:\s+(\d+)\s+kB/);
  return match ? Number(match[1]) / 1024 : process.memoryUsage().rss / 1048576;
}

async function main() {
  const options = parseArgs(process.argv);
  if (!fs.existsSync(options.file)) throw new Error(`fixture not found: ${options.file}`);

  if (global.gc) global.gc();
  const loadStart = performance.now();
  const book = await readReconciliation(options.file, { projection: ["单号", "日期"] });
  const loadMs = performance.now() - loadStart;

  const arrayStart = performance.now();
  const rows = rowsToArray(book.sheets[0]);
  const arrayMs = performance.now() - arrayStart;
  if (global.gc) global.gc();

  const memory = process.memoryUsage();
  const memoryReport = {
    rssMb: Number((memory.rss / 1048576).toFixed(1)),
    heapUsedMb: Number((memory.heapUsed / 1048576).toFixed(1)),
    peakRssMb: Number(peakRssMb().toFixed(1)),
  };

  const expectedIds = Array.from(
    { length: 1000 },
    (_, index) => (BASE_ORDER_NUMBER + BigInt(index)).toString()
  );
  const audit = auditReconciliation(book, {
    rows,
    expectedIds,
    expectedSpecialDates: [
      { prefix: "1900-02-28" },
      { prefix: "1900-02-29" },
    ],
    expectedMergeCellCount: 1200,
    sampleSize: 1000,
  });

  const report = {
    file: options.file,
    bytes: book.bytes,
    loadMs: Number(loadMs.toFixed(1)),
    arrayMs: Number(arrayMs.toFixed(1)),
    ...memoryReport,
    auditOk: audit.ok,
    errors: audit.errors,
    checks: {
      rowCount: audit.checks.rowCount,
      idColumn: audit.checks.idColumn,
      dateColumn: audit.checks.dateColumn,
      idSampleCount: audit.checks.idSampleCount,
      idDistinct: audit.checks.idDistinct,
      malformedIds: audit.checks.malformedIds,
      serialDateCount: audit.checks.serialDateCount,
      specialDates: audit.checks.specialDates,
      mergeCellCount: audit.checks.mergeCellCount,
      emptyMergeCellCount: audit.checks.emptyMergeCellCount,
      mergeReports: audit.checks.mergeReports,
    },
    numericPrecisionDemonstration: {
      source: "880123456789012001",
      javascriptNumber: String(Number("880123456789012001")),
      preservedByReader: expectedIds[0],
    },
  };

  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!audit.ok) process.exitCode = 2;
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
});
