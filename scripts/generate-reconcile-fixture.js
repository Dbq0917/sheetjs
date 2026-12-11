'use strict';

const fs = require("node:fs");
const path = require("node:path");
const { ZipWriter } = require("../lib/zip-writer");

const BASE_ORDER_NUMBER = 880123456789012001n;
const NORMAL_DATE_SERIAL = "44928.33333333333";
const SPECIAL_DATE_ROW_INDEXES = new Map([
  [1000, "59"],
  [1001, "60"],
]);
const MERGE_TOP_TEXT = "40×30合并区：左上格文字必须扩散到全部1200格";

function xmlEscape(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function parseArguments(argv) {
  const options = {
    rows: Number(process.env.FIXTURE_ROWS || 200000),
    payloadLength: Number(process.env.FIXTURE_PAYLOAD_LENGTH || 212),
    output: process.env.FIXTURE_PATH || "/tmp/feedback-reconcile/reconcile-200k.xlsx",
  };
  for (let index = 2; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--rows") options.rows = Number(argv[++index]);
    else if (argument === "--payload-length") options.payloadLength = Number(argv[++index]);
    else if (argument === "--output" || argument === "--out") options.output = argv[++index];
  }
  return options;
}

function deterministicCode(seed, length) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  let state = (seed >>> 0) || 1;
  let output = "";
  for (let index = 0; index < length; index += 1) {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    const random = ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    output += alphabet[Math.floor(random * alphabet.length)];
  }
  return output;
}

function inlineCell(reference, value, styleIndex) {
  const style = styleIndex === undefined ? "" : ` s="${styleIndex}"`;
  return `<c r="${reference}"${style} t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
}

function numericCell(reference, value, styleIndex) {
  const style = styleIndex === undefined ? "" : ` s="${styleIndex}"`;
  return `<c r="${reference}"${style}><v>${value}</v></c>`;
}

function buildWideDetailSheet(options) {
  const headers = [
    "序号", "单号", "日期", "客户编号", "客户名称", "金额", "状态",
    "渠道", "备注", "核验码", "地区", "操作员", "原始摘要",
  ];
  const regions = ["上海", "北京", "广州", "成都", "沈阳"];
  const channels = ["线下", "线上", "接口", "批量"];
  const statuses = ["已核对", "待复核", "异常", "已入账"];
  const customerRegions = ["华东", "华南", "华北", "西南", "东北"];
  const rows = [];

  const headerCells = headers.map((header, column) =>
    inlineCell(`${String.fromCharCode(65 + column)}1`, header)
  ).join("");
  rows.push(`<row r="1" spans="1:${headers.length}">${headerCells}</row>`);

  for (let index = 0; index < options.rows; index += 1) {
    const rowNumber = index + 2;
    const orderNumber = (BASE_ORDER_NUMBER + BigInt(index)).toString();
    const dateSerial = SPECIAL_DATE_ROW_INDEXES.get(index) || NORMAL_DATE_SERIAL;
    const customerCode = `CUST-${String((index % 5000) + 1).padStart(6, "0")}`;
    const customerName = `${customerRegions[index % customerRegions.length]}客户${String((index % 997) + 1).padStart(4, "0")}`;
    const amount = (1234.56 + (index % 1000) / 100).toFixed(2);
    const status = statuses[index % statuses.length];
    const channel = channels[index % channels.length];
    const region = regions[index % regions.length];
    const operator = `操作员${String((index % 80) + 1).padStart(3, "0")}`;
    const remark = `第${index + 1}笔对账记录：单号与日期必须逐位、逐日历分量核对，合并区文字单独扩散。`;
    const verificationCode = deterministicCode(index + 1, 24);
    const payload = deterministicCode((index + 7) * 2654435761, options.payloadLength);

    const cells = [
      numericCell(`A${rowNumber}`, index + 1),
      numericCell(`B${rowNumber}`, orderNumber),
      numericCell(`C${rowNumber}`, dateSerial, 2),
      inlineCell(`D${rowNumber}`, customerCode),
      inlineCell(`E${rowNumber}`, customerName),
      numericCell(`F${rowNumber}`, amount),
      inlineCell(`G${rowNumber}`, status),
      inlineCell(`H${rowNumber}`, channel),
      inlineCell(`I${rowNumber}`, remark),
      inlineCell(`J${rowNumber}`, verificationCode),
      inlineCell(`K${rowNumber}`, region),
      inlineCell(`L${rowNumber}`, operator),
      inlineCell(`M${rowNumber}`, payload),
    ].join("");
    rows.push(`<row r="${rowNumber}" spans="1:${headers.length}">${cells}</row>`);
  }

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<dimension ref="A1:M${options.rows + 1}"/>
<sheetViews><sheetView workbookViewId="0"/></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<sheetData>${rows.join("")}</sheetData>
<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>
</worksheet>`;
}

function buildDetailSheet(options) {
  const headers = ["序号", "单号", "日期", "对账备注"];
  const rows = [];
  const headerCells = headers.map((header, column) =>
    inlineCell(`${String.fromCharCode(65 + column)}1`, header)
  ).join("");
  rows.push(`<row r="1" spans="1:${headers.length}">${headerCells}</row>`);

  for (let index = 0; index < options.rows; index += 1) {
    const rowNumber = index + 2;
    const orderNumber = (BASE_ORDER_NUMBER + BigInt(index)).toString();
    const dateSerial = SPECIAL_DATE_ROW_INDEXES.get(index) || NORMAL_DATE_SERIAL;
    const note = `第${index + 1}笔对账记录：单号逐位核对，日期按Excel日历分量解释。${deterministicCode(index + 991, options.payloadLength)}`;
    const cells = [
      numericCell(`A${rowNumber}`, index + 1),
      numericCell(`B${rowNumber}`, orderNumber),
      numericCell(`C${rowNumber}`, dateSerial, 2),
      inlineCell(`D${rowNumber}`, note),
    ].join("");
    rows.push(`<row r="${rowNumber}" spans="1:${headers.length}">${cells}</row>`);
  }

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<dimension ref="A1:D${options.rows + 1}"/>
<sheetViews><sheetView workbookViewId="0"/></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<sheetData>${rows.join("")}</sheetData>
<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>
</worksheet>`;
}

function buildMergeSheet() {
  const cells = [inlineCell("A1", MERGE_TOP_TEXT)].join("");
  const rows = [`<row r="1" spans="1:30">${cells}</row>`];
  for (let row = 2; row <= 40; row += 1) {
    rows.push(`<row r="${row}" spans="1:30"/>`);
  }
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<dimension ref="A1:AD40"/>
<sheetViews><sheetView workbookViewId="0"/></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<sheetData>${rows.join("")}</sheetData>
<mergeCells count="1"><mergeCell ref="A1:AD40"/></mergeCells>
<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>
</worksheet>`;
}

function buildStyles() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd hh:mm:ss"/></numFmts>
<cellXfs count="3">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/>
</cellXfs>
</styleSheet>`;
}

function buildWorkbook() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets>
<sheet name="对账明细" sheetId="1" r:id="rId1"/>
<sheet name="合并区" sheetId="2" r:id="rId2"/>
</sheets>
</workbook>`;
}

function buildWorkbookRelationships() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;
}

function buildRootRelationships() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;
}

function buildContentTypes() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;
}

function generateFixture(options) {
  const writer = new ZipWriter();
  writer.add("[Content_Types].xml", buildContentTypes());
  writer.add("_rels/.rels", buildRootRelationships());
  writer.add("xl/workbook.xml", buildWorkbook());
  writer.add("xl/_rels/workbook.xml.rels", buildWorkbookRelationships());
  writer.add("xl/styles.xml", buildStyles());
  writer.add("xl/worksheets/sheet1.xml", buildDetailSheet(options));
  writer.add("xl/worksheets/sheet2.xml", buildMergeSheet(), { level: 6 });
  const output = writer.writeFile(options.output);
  const stats = fs.statSync(output);
  return { output, bytes: stats.size, rows: options.rows, payloadLength: options.payloadLength };
}

if (require.main === module) {
  const options = parseArguments(process.argv);
  const result = generateFixture(options);
  console.log(JSON.stringify(result, null, 2));
}

module.exports = {
  generateFixture,
  parseArguments,
  BASE_ORDER_NUMBER,
  SPECIAL_DATE_ROW_INDEXES,
  MERGE_TOP_TEXT,
};
