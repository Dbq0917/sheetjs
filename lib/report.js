// 统一报表导出管线：网页下载与凌晨批处理共用这一份代码，
// 同一份数据两边产出的工作簿逐格一致。

const XLSX = require("xlsx");
const { roundAmount, columnLetter } = require("./amount");

const META_SHEET = "__report_meta__";
const META_VERSION = 1;

// 规范化输入模型。调用方只描述业务，不直接碰单元格。
// {
//   title: "2024年Q1季度汇总",
//   quarter: "2024Q1",
//   sheetName: "季度报表",
//   headers: ["序号", "商品", "单价", "数量", "金额"],
//   rows: [[1, "螺丝", 12.3, 2]],          // 不含金额列
//   amount: { priceColumn: 2, qtyColumn: 3, decimals: 2 },
//   cols: [{ wch: 12.3 }, ...],           // 与老表逐列一致
//   rows: [{ hpt: 20.5 }, ...]
// }

function assertModel(model) {
  if (!model || typeof model !== "object") throw new Error("缺少报表模型");
  if (!model.title || typeof model.title !== "string") {
    throw new Error("标题缺失，无法识别季度归属");
  }
  if (!model.quarter || typeof model.quarter !== "string") {
    throw new Error("季度标识缺失");
  }
  if (!Array.isArray(model.headers) || model.headers.length === 0) {
    throw new Error("表头缺失");
  }
  if (!Array.isArray(model.rows)) throw new Error("数据行缺失");
  if (!model.amount || typeof model.amount.priceColumn !== "number") {
    throw new Error("金额列配置缺失");
  }
  const headerCount = model.headers.length;
  model.rows.forEach((row, index) => {
    if (row.length !== headerCount - 1) {
      throw new Error(
        "第 " + (index + 1) + " 行列数 " + row.length +
        " 与表头（金额列外应为 " + (headerCount - 1) + " 列）不符"
      );
    }
  });
}

function normalizedLayout(model) {
  const headerCount = model.headers.length;
  const cols = Array.isArray(model.cols)
    ? model.cols.slice(0, headerCount)
    : [];
  while (cols.length < headerCount) cols.push({});
  const rows = Array.isArray(model.rows) ? model.rows : [];
  const rowHeights = Array.isArray(model.rowHeights)
    ? model.rowHeights.slice()
    : [];
  const totalRows = rows.length + 2; // 标题行 + 表头行 + 数据行
  while (rowHeights.length < totalRows) rowHeights.push({});
  return { cols, rowHeights, dataRowCount: rows.length };
}

// 金额列追加到每行末尾，写公式 + 缓存数值，保证 CSV 与无公式引擎也能读到数。
function buildGrid(model) {
  const { priceColumn, qtyColumn, decimals = 2 } = model.amount;
  const amountColumn = model.headers.length - 1;
  const grid = [];
  const amounts = [];

  model.rows.forEach((row, rowIndex) => {
    const price = row[priceColumn];
    const qty = row[qtyColumn];
    if (typeof price !== "number" || typeof qty !== "number") {
      throw new Error(
        "第 " + (rowIndex + 1) + " 行单价或数量不是数字，金额无法生成"
      );
    }
    const amount = roundAmount(price * qty, decimals);
    amounts.push(amount);

    // 表内行号：标题占第 1 行、表头第 2 行，数据从第 3 行开始
    const excelRow = rowIndex + 3;
    const priceRef = columnLetter(priceColumn) + excelRow;
    const qtyRef = columnLetter(qtyColumn) + excelRow;
    const formulaCell = {
      t: "n",
      v: amount,
      f: priceRef + "*" + qtyRef
    };
    grid.push(row.concat([formulaCell]));
  });

  return { grid, amounts, amountColumn };
}

// 合并区域内除左上角锚点外，必须是“真的没有格子”，而不是空字符串格子；
// 否则下游逐格统计会把一条标题数成多份。
function clearMergeShadowCells(worksheet) {
  const merges = worksheet["!merges"] || [];
  merges.forEach((merge) => {
    for (let row = merge.s.r; row <= merge.e.r; row++) {
      for (let col = merge.s.c; col <= merge.e.c; col++) {
        if (row === merge.s.r && col === merge.s.c) continue;
        const address = XLSX.utils.encode_cell({ r: row, c: col });
        const cell = worksheet[address];
        if (cell && (cell.v === "" || cell.v === null || cell.v === undefined)) {
          delete worksheet[address];
        }
      }
    }
  });
}

// 清掉全表残留的空字符串单元格（aoa_to_sheet 会为 "" 建格子）。
function clearBlankCells(worksheet) {
  Object.keys(worksheet).forEach((address) => {
    if (address[0] === "!") return;
    const cell = worksheet[address];
    if (cell && cell.t === "s" && cell.v === "") delete worksheet[address];
  });
}

function buildMetaSheet(model, layout, amounts) {
  const payload = {
    version: META_VERSION,
    quarter: model.quarter,
    title: model.title,
    sheetName: model.sheetName || "Sheet1",
    cols: Array.isArray(model.cols) ? model.cols : [],
    rowHeights: Array.isArray(model.rowHeights) ? model.rowHeights : [],
    dataRowCount: layout.dataRowCount,
    amounts
  };
  const metaSheet = XLSX.utils.aoa_to_sheet([
    ["key", "value"],
    ["version", String(META_VERSION)],
    ["payload", JSON.stringify(payload)]
  ]);
  return { metaSheet, payload };
}

function readMeta(workbook) {
  const metaSheet = workbook.Sheets[META_SHEET];
  if (!metaSheet || !metaSheet.B3) return null;
  try {
    return JSON.parse(metaSheet.B3.v);
  } catch (error) {
    return null;
  }
}

// 从规范化模型构建工作簿。
function buildWorkbook(model) {
  assertModel(model);
  const layout = normalizedLayout(model);
  const { grid, amounts, amountColumn } = buildGrid(model);

  const headerCount = model.headers.length;
  const aoa = [new Array(headerCount).fill(""), model.headers.slice()].concat(grid);
  aoa[0][0] = model.title;

  const worksheet = XLSX.utils.aoa_to_sheet(aoa);
  // 标题跨整宽合并：只在左上角写一条，其余位置物理上不存在单元格
  worksheet["!merges"] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: headerCount - 1 } }
  ];
  worksheet["!cols"] = layout.cols.map((col) => Object.assign({}, col));
  if (layout.rowHeights.length) {
    worksheet["!rows"] = layout.rowHeights.map((row) =>
      row ? Object.assign({}, row) : {}
    );
  }
  clearBlankCells(worksheet);
  clearMergeShadowCells(worksheet);

  const workbook = XLSX.utils.book_new();
  const sheetName = model.sheetName || "Sheet1";
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);

  const { metaSheet } = buildMetaSheet(model, layout, amounts);
  XLSX.utils.book_append_sheet(workbook, metaSheet, META_SHEET);
  workbook.Workbook = workbook.Workbook || {};
  workbook.Workbook.Sheets = workbook.Workbook.Sheets || [];
  workbook.Workbook.Sheets[1] = Object.assign(
    workbook.Workbook.Sheets[1] || {},
    { Hidden: 2 }
  );
  workbook.Props = Object.assign({}, workbook.Props, {
    Comments: "report-quarter=" + model.quarter
  });

  return { workbook, amounts, amountColumn, sheetName };
}

// 固定写入选项，两个入口必须传同一份配置，避免选项漂移导致逐格不一致。
const WRITE_OPTIONS = Object.freeze({
  type: "buffer",
  bookType: "xlsx",
  cellStyles: true,
  compression: true
});

function writeXlsx(model) {
  const built = buildWorkbook(model);
  const buffer = XLSX.write(built.workbook, WRITE_OPTIONS);
  return {
    buffer,
    amounts: built.amounts,
    amountColumn: built.amountColumn,
    sheetName: built.sheetName
  };
}

// CSV 走同一份工作簿模型，金额取缓存数值，保证 300 条一格不缺。
function writeCsv(model) {
  const built = buildWorkbook(model);
  const worksheet = built.workbook.Sheets[built.sheetName];
  const csv = XLSX.utils.sheet_to_csv(worksheet, {
    raw: true,
    blankrows: false,
    forceQuotes: false
  });
  // 统一带 UTF-8 BOM，Excel 直接打开中文不乱码；两条出口共用同一函数
  return "\uFEFF" + csv;
}

// 导出前强校验：金额缺一格直接失败，绝不静默交空栏。
function verifyAmounts(model, buffer) {
  const workbook = XLSX.read(buffer, { type: "buffer", cellStyles: true });
  const worksheet = workbook.Sheets[model.sheetName || "Sheet1"];
  const meta = readMeta(workbook);
  const expectedCount = model.rows.length;
  const amountColumn = model.headers.length - 1;
  let seen = 0;
  for (let index = 0; index < expectedCount; index++) {
    const address = XLSX.utils.encode_cell({
      r: index + 2,
      c: amountColumn
    });
    const cell = worksheet[address];
    if (!cell || typeof cell.v !== "number" || !Number.isFinite(cell.v)) {
      throw new Error("金额校验失败：第 " + (index + 1) + " 行金额缺失");
    }
    if (meta && meta.amounts[index] !== cell.v) {
      throw new Error("金额校验失败：第 " + (index + 1) + " 行缓存值不一致");
    }
    seen++;
  }
  if (seen !== expectedCount) {
    throw new Error("金额校验失败：应有 " + expectedCount + " 条，实有 " + seen);
  }
  return seen;
}

// 以上一版文件为模板回填：沿用模板里的栏宽行高与合并，只替换数据，
// 不允许把宽度带回默认值。
function fillTemplate(templateBuffer, model) {
  const template = XLSX.read(templateBuffer, {
    type: "buffer",
    cellStyles: true
  });
  const meta = readMeta(template);
  const sheetName =
    (meta && meta.sheetName) || model.sheetName || template.SheetNames[0];
  const templateSheet = template.Sheets[sheetName];
  if (!templateSheet) throw new Error("模板中找不到工作表 " + sheetName);

  const inheritedCols =
    (meta && meta.cols) ||
    (templateSheet["!cols"] && templateSheet["!cols"].map((col) =>
      Object.assign({}, col)
    ));
  const inheritedRowHeights =
    (meta && meta.rowHeights) ||
    (templateSheet["!rows"] && templateSheet["!rows"].map((row) =>
      Object.assign({}, row)
    ));

  const nextModel = Object.assign({}, model, {
    sheetName,
    cols: inheritedCols || model.cols,
    rowHeights: inheritedRowHeights || model.rowHeights
  });
  const built = buildWorkbook(nextModel);
  const buffer = XLSX.write(built.workbook, WRITE_OPTIONS);
  return {
    buffer,
    amounts: built.amounts,
    amountColumn: built.amountColumn,
    sheetName,
    model: nextModel
  };
}

module.exports = {
  META_SHEET,
  buildWorkbook,
  writeXlsx,
  writeCsv,
  verifyAmounts,
  fillTemplate,
  readMeta,
  clearMergeShadowCells,
  clearBlankCells,
  WRITE_OPTIONS
};
