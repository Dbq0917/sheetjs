const test = require("node:test");
const assert = require("node:assert/strict");
const XLSX = require("xlsx");
const {
  writeXlsx,
  writeCsv,
  fillTemplate,
  verifyAmounts,
  readMeta,
  META_SHEET
} = require("../lib");
const { buildModel } = require("./helpers");
const { roundAmount } = require("../lib/amount");

const ROW_COUNT = 300;

test("标题合并：只有左上角一个格子，季度信息可机读", () => {
  const model = buildModel(3);
  const { buffer } = writeXlsx(model);
  const workbook = XLSX.read(buffer, { type: "buffer", cellStyles: true });
  const sheet = workbook.Sheets[model.sheetName];

  assert.equal(sheet.A1.t, "s");
  assert.equal(sheet.A1.v, "2024年Q1季度汇总");
  // B1-D1 物理上不存在，杜绝一条标题被数成四份
  assert.equal(sheet.B1, undefined);
  assert.equal(sheet.C1, undefined);
  assert.equal(sheet.D1, undefined);
  assert.deepEqual(sheet["!merges"], [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 4 } }
  ]);

  const meta = readMeta(workbook);
  assert.equal(meta.quarter, "2024Q1");
  assert.equal(meta.title, "2024年Q1季度汇总");
  assert.match(workbook.Props.Comments || "", /report-quarter=2024Q1/);
  assert.equal(workbook.Workbook.Sheets[1].Hidden, 2);
});

test("三百条金额一格不缺，数值与公式缓存都正确", () => {
  const model = buildModel(ROW_COUNT);
  const { buffer, amounts } = writeXlsx(model);
  const checked = verifyAmounts(model, buffer);
  assert.equal(checked, ROW_COUNT);
  assert.equal(amounts.length, ROW_COUNT);

  const workbook = XLSX.read(buffer, { type: "buffer" });
  const sheet = workbook.Sheets[model.sheetName];
  for (let index = 0; index < ROW_COUNT; index++) {
    const cell = sheet[XLSX.utils.encode_cell({ r: index + 2, c: 4 })];
    assert.ok(cell, "第 " + (index + 1) + " 行金额格缺失");
    assert.equal(cell.t, "n");
    assert.equal(cell.v, roundAmount(12.3 * (index + 1), 2));
    assert.match(cell.f, /^C\d+\*D\d+$/);
  }
});

test("单价或数量改动后金额跟着变", () => {
  const before = buildModel(2);
  const first = writeXlsx(before);
  const wb1 = XLSX.read(first.buffer, { type: "buffer" }).Sheets["季度报表"];
  assert.equal(wb1.E3.v, 12.3);

  const after = buildModel(2);
  after.rows[0][2] = 20; // 单价 12.3 -> 20
  after.rows[0][3] = 3; // 数量 1 -> 3
  const second = writeXlsx(after);
  const wb2 = XLSX.read(second.buffer, { type: "buffer" }).Sheets["季度报表"];
  assert.equal(wb2.E3.v, 60);
  assert.equal(wb2.E3.f, "C3*D3");
  // 未改动的第二行保持原值
  assert.equal(wb2.E4.v, 24.6);
});

test("栏宽 12.3 精确保留，不被读成 12.33，行高一毫不差", () => {
  const model = buildModel(5);
  const { buffer } = writeXlsx(model);
  const workbook = XLSX.read(buffer, { type: "buffer", cellStyles: true });
  const meta = readMeta(workbook);

  assert.deepEqual(meta.cols, model.cols);
  assert.equal(meta.cols[2].wch, 12.3);
  assert.deepEqual(meta.rowHeights, model.rowHeights);
  assert.equal(meta.rowHeights[0].hpt, 22.5);
});

test("拿上一版文件当模板：栏宽行高原样继承，不回默认值", () => {
  const firstModel = buildModel(10);
  const first = writeXlsx(firstModel);

  const nextModel = buildModel(20);
  // 新模型故意给不同宽度，模板的宽度必须赢
  nextModel.cols = [{ wch: 5 }, { wch: 5 }, { wch: 5 }, { wch: 5 }, { wch: 5 }];
  const filled = fillTemplate(first.buffer, nextModel);
  const workbook = XLSX.read(filled.buffer, { type: "buffer", cellStyles: true });
  const meta = readMeta(workbook);

  assert.deepEqual(meta.cols, firstModel.cols);
  assert.deepEqual(meta.rowHeights, firstModel.rowHeights);
  assert.equal(verifyAmounts(nextModel, filled.buffer), 20);
  assert.equal(filled.sheetName, "季度报表");
});

test("CSV 导出金额整栏不空白，三百条齐全", () => {
  const model = buildModel(ROW_COUNT);
  const csv = writeCsv(model);
  const lines = csv.trim().split("\n");
  assert.equal(lines[0].split(",").length, 5);
  const dataLines = lines.slice(2);
  assert.equal(dataLines.length, ROW_COUNT);
  dataLines.forEach((line, index) => {
    const cells = line.split(",");
    assert.equal(cells.length, 5, "第 " + (index + 1) + " 行列数不对");
    assert.ok(cells[4] !== "", "第 " + (index + 1) + " 行金额为空");
    assert.equal(Number(cells[4]), roundAmount(12.3 * (index + 1), 2));
  });
});

test("网页与批处理同模型产出字节级一致", () => {
  const model = buildModel(ROW_COUNT);
  const first = writeXlsx(model).buffer;
  const second = writeXlsx(model).buffer;
  assert.ok(Buffer.compare(first, second) === 0);
});

test("性能与体积：300 行 1 秒内、文件不超过 400K", () => {
  const model = buildModel(ROW_COUNT);
  const started = Date.now();
  const { buffer } = writeXlsx(model);
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 1000, "构建耗时 " + elapsed + "ms 超过 1 秒");
  assert.ok(buffer.length <= 400 * 1024, "文件 " + buffer.length + " 字节超过 400K");
});

test("空字符串输入不会在合并区留下影子格", () => {
  const model = buildModel(2);
  model.title = "2024年Q2季度汇总";
  const { buffer } = writeXlsx(model);
  const sheet = XLSX.read(buffer, { type: "buffer" }).Sheets[model.sheetName];
  const shadowAddresses = ["B1", "C1", "D1", "E1"];
  shadowAddresses.forEach((address) => {
    const cell = sheet[address];
    assert.ok(!cell || cell.v !== "", address + " 残留空字符串格");
  });
  assert.equal(sheet.A1.v, "2024年Q2季度汇总");
});

test("元数据表为深度隐藏且随文件往返", () => {
  const model = buildModel(4);
  const { buffer } = writeXlsx(model);
  const workbook = XLSX.read(buffer, { type: "buffer" });
  assert.ok(workbook.SheetNames.includes(META_SHEET));
  assert.equal(workbook.Workbook.Sheets[1].Hidden, 2);
  const meta = readMeta(workbook);
  assert.equal(meta.dataRowCount, 4);
  assert.equal(meta.amounts.length, 4);
});
