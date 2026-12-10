const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const XLSX = require("xlsx");
const { createServer } = require("../lib/web-server");
const { writeXlsx } = require("../lib");
const { buildModel } = require("./helpers");

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "report-export-"));
}

test("网页 HTTP 导出与库直调字节一致，金额头齐全", async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  try {
    const model = buildModel(300);
    const response = await fetch("http://localhost:" + port + "/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model })
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-amount-cells"), "300");
    const webBuffer = Buffer.from(await response.arrayBuffer());
    const libBuffer = writeXlsx(model).buffer;
    assert.ok(Buffer.compare(webBuffer, libBuffer) === 0);

    const csvResponse = await fetch(
      "http://localhost:" + port + "/export?format=csv",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model })
      }
    );
    const csv = await csvResponse.text();
    assert.equal(csv.trim().split("\n").length, 302);
    // undici 的 text() 会剥离 BOM，这里校验数据行金额齐全
    csv.trim().split("\n").slice(2).forEach((line) => {
      assert.notEqual(line.split(",")[4], "");
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("网页模板回填：栏宽继承上一版且金额 300 格齐全", async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  try {
    const first = writeXlsx(buildModel(10));
    const nextModel = buildModel(300);
    const response = await fetch("http://localhost:" + port + "/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: nextModel,
        template: first.buffer.toString("base64")
      })
    });
    assert.equal(response.status, 200);
    const buffer = Buffer.from(await response.arrayBuffer());
    const workbook = XLSX.read(buffer, { type: "buffer" });
    const meta = JSON.parse(workbook.Sheets.__report_meta__.B3.v);
    assert.deepEqual(meta.cols, buildModel(10).cols);
    assert.equal(meta.amounts.length, 300);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("批处理 CLI 导出与网页/库结果一致，并支持模板与 CSV", () => {
  const dir = tempDir();
  const model = buildModel(300);
  const inputPath = path.join(dir, "data.json");
  const outPath = path.join(dir, "report.xlsx");
  const csvPath = path.join(dir, "report.csv");
  const templatePath = path.join(dir, "old.xlsx");
  fs.writeFileSync(inputPath, JSON.stringify(model));
  fs.writeFileSync(templatePath, writeXlsx(buildModel(50)).buffer);

  const cli = spawnSync(
    process.execPath,
    [
      path.join(__dirname, "..", "bin", "batch-export.js"),
      "--input", inputPath,
      "--template", templatePath,
      "--out", outPath,
      "--csv", csvPath
    ],
    { encoding: "utf8" }
  );
  assert.equal(cli.status, 0, cli.stderr);
  assert.match(cli.stdout, /金额校验 300 格/);

  const cliBuffer = fs.readFileSync(outPath);
  // 模板模式继承了模板的 sheet 名与宽度，直接对库走同模型同模板比对
  const { fillTemplate } = require("../lib");
  const libBuffer = fillTemplate(fs.readFileSync(templatePath), model).buffer;
  assert.ok(Buffer.compare(cliBuffer, libBuffer) === 0);

  const csv = fs.readFileSync(csvPath, "utf8");
  const lines = csv.trim().split("\n");
  assert.equal(lines.length, 302);
  assert.ok(csv.startsWith("\uFEFF"));
  lines.slice(2).forEach((line) => {
    const cells = line.split(",");
    assert.equal(cells.length, 5);
    assert.notEqual(cells[4], "");
  });
});

test("坏数据被拒绝，不会吐出缺金额的文件", () => {
  const dir = tempDir();
  const model = buildModel(2);
  model.rows[0][2] = "不是数字";
  const inputPath = path.join(dir, "bad.json");
  const outPath = path.join(dir, "bad.xlsx");
  fs.writeFileSync(inputPath, JSON.stringify(model));
  const cli = spawnSync(
    process.execPath,
    [
      path.join(__dirname, "..", "bin", "batch-export.js"),
      "--input", inputPath,
      "--out", outPath
    ],
    { encoding: "utf8" }
  );
  assert.notEqual(cli.status, 0);
  assert.ok(!fs.existsSync(outPath));
});
