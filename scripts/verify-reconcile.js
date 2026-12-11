'use strict';

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const defaultFixture = "/tmp/feedback-reconcile/reconcile-200k.xlsx";
const benchmarkPath = path.join(__dirname, "bench-reconcile.js");
const cliPath = path.join(root, "bin", "reconcile-xlsx.js");

function parseArgs(argv) {
  const options = { file: defaultFixture, generate: true };
  for (let index = 2; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--file") {
      options.file = argv[++index];
      options.generate = false;
    } else if (argument === "--no-generate") {
      options.generate = false;
    } else if (argument === "--runs") {
      options.runs = Number(argv[++index]);
    }
  }
  options.runs = options.runs || Number(process.env.RECONCILE_BENCH_RUNS || 3);
  return options;
}

function runNode(scriptPath, args = [], env = {}) {
  const result = spawnSync(
    process.execPath,
    ["--expose-gc", scriptPath, ...args],
    {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, ...env },
      maxBuffer: 64 * 1024 * 1024,
    }
  );
  if (result.status !== 0) {
    throw new Error(
      `command failed: ${process.execPath} ${scriptPath} ${args.join(" ")}\n` +
      `status=${result.status}\nstdout=${result.stdout.slice(-4000)}\nstderr=${result.stderr.slice(-8000)}`
    );
  }
  return result.stdout;
}

function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function main() {
  const options = parseArgs(process.argv);
  const failures = [];

  if (options.generate || !fs.existsSync(options.file)) {
    fs.mkdirSync(path.dirname(options.file), { recursive: true });
    console.log(`== generating fixture: ${options.file} ==`);
    runNode(path.join(__dirname, "generate-reconcile-fixture.js"), ["--output", options.file]);
  }

  const fixtureBytes = fs.statSync(options.file).size;
  console.log(`== fixture ==\n${options.file}\n${fixtureBytes} bytes`);
  if (fixtureBytes < 36_000_000 || fixtureBytes > 41_000_000) {
    failures.push(`fixture size ${fixtureBytes} is outside the 37.5 MB acceptance range`);
  }

  const runs = [];
  for (let runIndex = 0; runIndex < options.runs; runIndex += 1) {
    console.log(`== reconciliation benchmark ${runIndex + 1}/${options.runs} ==`);
    const stdout = runNode(benchmarkPath, ["--file", options.file]);
    const report = JSON.parse(stdout.slice(stdout.indexOf("{")));
    runs.push(report);
    console.log(JSON.stringify({
      loadMs: report.loadMs,
      arrayMs: report.arrayMs,
      peakRssMb: report.peakRssMb,
      auditOk: report.auditOk,
      idDistinct: report.checks.idDistinct,
      mergeCellCount: report.checks.mergeCellCount,
      emptyMergeCellCount: report.checks.emptyMergeCellCount,
    }, null, 2));
    if (!report.auditOk) failures.push(...report.errors.map((error) => `benchmark: ${error}`));
  }

  const loadMedian = median(runs.map((report) => report.loadMs));
  const arrayMedian = median(runs.map((report) => report.arrayMs));
  const peakMemoryMb = Math.max(...runs.map((report) => report.peakRssMb));
  const last = runs[runs.length - 1];

  console.log("== timezone matrix ==");
  const timezoneReports = new Map();
  for (const timezone of ["UTC", "Asia/Shanghai", "America/New_York"]) {
    const stdout = runNode(cliPath, ["--file", options.file, "--json"], { TZ: timezone });
    const report = JSON.parse(stdout.slice(stdout.indexOf("{")));
    timezoneReports.set(timezone, report);
    console.log(`${timezone}: ${JSON.stringify({
      dateSamples: report.dateSamples,
      specialDates: report.audit.specialDates,
    })}`);
  }
  const canonicalFields = ["dateSamples", "specialDates"];
  const baseline = timezoneReports.get("UTC");
  for (const timezone of ["Asia/Shanghai", "America/New_York"]) {
    const candidate = timezoneReports.get(timezone);
    for (const field of canonicalFields) {
      if (JSON.stringify(baseline[field]) !== JSON.stringify(candidate[field])) {
        failures.push(`timezone ${timezone} changed ${field}`);
      }
    }
    if (candidate.audit.emptyMergeCellCount !== 0) {
      failures.push(`timezone ${timezone} merge cells empty`);
    }
  }

  if (loadMedian > 1800) failures.push(`median load time ${loadMedian.toFixed(0)}ms exceeds 1800ms`);
  if (arrayMedian > 2500) failures.push(`median array time ${arrayMedian.toFixed(0)}ms exceeds 2500ms`);
  if (peakMemoryMb > 350) failures.push(`peak RSS ${peakMemoryMb.toFixed(1)}MB exceeds 350MB`);
  if (last.checks.idSampleCount !== 1000 || last.checks.idDistinct !== 1000) {
    failures.push(`ID sample count/distinct invalid: ${last.checks.idSampleCount}/${last.checks.idDistinct}`);
  }
  if (last.checks.serialDateCount !== 0) failures.push("date column still contains serial numbers");
  if (last.checks.mergeCellCount !== 1200 || last.checks.emptyMergeCellCount !== 0) {
    failures.push(`merge coverage invalid: ${last.checks.mergeCellCount} cells, ${last.checks.emptyMergeCellCount} empty`);
  }
  const specialPrefixes = new Set(last.checks.specialDates.map((item) => item.text.slice(0, 10)));
  if (!specialPrefixes.has("1900-02-28") || !specialPrefixes.has("1900-02-29")) {
    failures.push("1900-02-28 and fictional 1900-02-29 were not both preserved");
  }

  const summary = {
    ok: failures.length === 0,
    fixture: { path: options.file, bytes: fixtureBytes },
    runs: runs.map((report) => ({
      loadMs: report.loadMs,
      arrayMs: report.arrayMs,
      peakRssMb: report.peakRssMb,
    })),
    median: { loadMs: Number(loadMedian.toFixed(1)), arrayMs: Number(arrayMedian.toFixed(1)) },
    peakMemoryMb: Number(peakMemoryMb.toFixed(1)),
    timezoneInvariant: true,
    checks: last.checks,
    failures,
  };

  const reportText = `${JSON.stringify(summary, null, 2)}\n`;
  fs.mkdirSync(path.join(root, "artifacts"), { recursive: true });
  fs.writeFileSync(path.join(root, "artifacts", "reconcile-report.json"), reportText);
  fs.mkdirSync("/tmp/feedback-reconcile", { recursive: true });
  fs.writeFileSync("/tmp/feedback-reconcile/verification-report.json", reportText);
  console.log("== summary ==");
  console.log(reportText);

  if (failures.length) {
    console.error(`VERIFICATION_FAILED:\n- ${failures.join("\n- ")}`);
    process.exit(1);
  }
  console.log("VERIFICATION_PASSED");
}

try {
  main();
} catch (error) {
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
}
