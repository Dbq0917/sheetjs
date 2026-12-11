'use strict';

const fs = require("node:fs");
const zlib = require("node:zlib");
const { ZipArchive } = require("./zip-lite");
const { decodeXmlText, parseAttributes, walkXml } = require("./xml-lite");
const { XmlStreamParser } = require("./xml-stream");
const { ExcelCalendarDate, excelSerialToCalendar, calendarText } = require("./calendar");

const DATE_NUMFMT_IDS = new Set([
  14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31,
  32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56,
  57, 58, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81,
]);

function dateFormatCodeLooksDate(formatCode) {
  const code = String(formatCode || "")
    .replace(/"[^"]*"/g, "")
    .replace(/\[[^\]]*\]/g, "");
  return /[ymd]/i.test(code) && /[ymdhs]/i.test(code);
}

function copyDecodedText(value) {
  const decoded = decodeXmlText(value);
  return Buffer.from(decoded, "utf8").toString("utf8");
}

const ROW_NUMBER_ATTRIBUTE = /\br="(\d+)"/;
const CELL_REFERENCE_ATTRIBUTE = /\br="([A-Z]+\d+)"/;
const CELL_TYPE_ATTRIBUTE = /\bt="([^"]*)"/;
const CELL_STYLE_ATTRIBUTE = /\bs="(\d+)"/;
const CELL_PATTERN = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gd;
const CELL_VALUE_PATTERN = /<v\b[^>]*>([\s\S]*?)<\/v>/d;
const CELL_INLINE_PATTERN = /<is\b[^>]*>([\s\S]*?)<\/is>/d;
const CELL_TEXT_PATTERN = /<t\b[^>]*>([\s\S]*?)<\/t>/gd;

function parseStyles(buffer) {
  const text = buffer.toString("utf8");
  const customFormats = new Map();
  const numFormatPattern = /<numFmt\b[^>]*?\/?>/g;
  let match;
  while ((match = numFormatPattern.exec(text)) !== null) {
    const attributes = parseAttributes(match[0]);
    if (attributes.numFmtId) {
      customFormats.set(Number(attributes.numFmtId), decodeXmlText(attributes.formatCode || ""));
    }
  }

  const dateStyles = new Set();
  const cellXfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(text);
  if (cellXfs) {
    const xfPattern = /<xf\b[^>]*?\/?>/g;
    let index = 0;
    while ((match = xfPattern.exec(cellXfs[1])) !== null) {
      const attributes = parseAttributes(match[0]);
      const formatId = Number(attributes.numFmtId || 0);
      const formatCode = customFormats.get(formatId);
      if (DATE_NUMFMT_IDS.has(formatId) || (formatCode && dateFormatCodeLooksDate(formatCode))) {
        dateStyles.add(index);
      }
      index += 1;
    }
  }
  return { dateStyles, customFormats };
}

function parseSharedStrings(buffer) {
  const strings = [];
  let currentStringParts = null;
  let textChunks = null;

  walkXml(buffer, {
    open(name) {
      if (name === "si") currentStringParts = [];
      if (name === "t") textChunks = [];
    },
    text(start, end, sourceBuffer) {
      if (textChunks) textChunks.push(sourceBuffer.toString("utf8", start, end));
    },
    close(name) {
      if (name === "t" && textChunks) {
        if (currentStringParts) currentStringParts.push(decodeXmlText(textChunks.join("")));
        textChunks = null;
      }
      if (name === "si") {
        strings.push(currentStringParts ? currentStringParts.join("") : "");
        currentStringParts = null;
      }
    },
  });
  return strings;
}

function columnIndexFromReference(reference) {
  const match = /^([A-Z]+)/.exec(String(reference || ""));
  if (!match) return -1;
  let index = 0;
  for (const character of match[1]) {
    index = index * 26 + (character.charCodeAt(0) - 64);
  }
  return index - 1;
}

function parseCellReference(reference) {
  const match = /^([A-Z]+)(\d+)$/.exec(String(reference || ""));
  if (!match) return { column: -1, row: -1 };
  return { column: columnIndexFromReference(match[1] + match[2]), row: Number(match[2]) - 1 };
}

function parseMergeRange(reference) {
  const parts = String(reference || "").split(":");
  const start = parseCellReference(parts[0]);
  const end = parseCellReference(parts[1] || parts[0]);
  return {
    ref: reference,
    startRow: start.row,
    startColumn: start.column,
    endRow: end.row,
    endColumn: end.column,
  };
}

function resolveWorksheetTarget(target) {
  const value = String(target || "").replace(/\\/g, "/");
  if (value.startsWith("/")) return value.slice(1);
  if (value.startsWith("xl/")) return value;
  return `xl/${value.replace(/^\.\//, "")}`;
}

function parseWorkbookMetadata(zip) {
  const workbookText = zip.read("xl/workbook.xml").toString("utf8");
  const relationships = new Map();

  if (zip.has("xl/_rels/workbook.xml.rels")) {
    const relationshipsText = zip.read("xl/_rels/workbook.xml.rels").toString("utf8");
    const relationshipPattern = /<Relationship\b[^>]*?\/?>/g;
    let match;
    while ((match = relationshipPattern.exec(relationshipsText)) !== null) {
      const attributes = parseAttributes(match[0]);
      if (attributes.Id && attributes.Target) {
        relationships.set(attributes.Id, resolveWorksheetTarget(attributes.Target));
      }
    }
  }

  const sheets = [];
  const sheetPattern = /<sheet\b[^>]*?\/?>/g;
  let match;
  let fallbackIndex = 0;
  while ((match = sheetPattern.exec(workbookText)) !== null) {
    const attributes = parseAttributes(match[0]);
    const relationshipId = attributes["r:id"] || attributes.id;
    const target = relationships.get(relationshipId) || `xl/worksheets/sheet${fallbackIndex + 1}.xml`;
    sheets.push({
      name: decodeXmlText(attributes.name || `Sheet${fallbackIndex + 1}`),
      sheetId: Number(attributes.sheetId || fallbackIndex + 1),
      relationshipId: relationshipId || "",
      target,
    });
    fallbackIndex += 1;
  }
  return { sheets };
}

function normalizeCellValue(cell, context) {
  if (cell.type === "s") {
    return context.sharedStrings[Number(cell.raw)] ?? "";
  }
  if (cell.type === "inlineStr") {
    return cell.textParts.join("");
  }
  if (cell.type === "str" || cell.type === "d") {
    return decodeXmlText(cell.raw);
  }
  if (cell.type === "b") {
    return cell.raw === "1";
  }
  if (cell.type === "e") {
    return cell.raw;
  }

  const raw = cell.raw;
  if (raw === "") return null;

  if (context.preserveLongIntegers !== false && /^[+-]?\d+$/.test(raw)) {
    const digits = raw.replace(/^[+-]/, "");
    if (digits.length > 15) return raw;
  }

  const numeric = Number(raw);
  if (context.dateStyles.has(cell.style) && Number.isFinite(numeric)) {
    if (context.dateMode === "serial") return numeric;
    const calendar = excelSerialToCalendar(numeric, { date1904: context.date1904 });
    if (context.dateMode === "native") return calendar ? calendar.toNativeDate() || calendar : null;
    return calendar;
  }
  return Number.isFinite(numeric) ? numeric : decodeXmlText(raw);
}

function createWorksheetVisitor(context) {
  const rows = [];
  const merges = [];
  let currentRow = null;
  let currentRowNumber = 0;
  let currentCell = null;
  let captureKind = null;
  let captureChunks = null;

  function finalizeCell() {
    if (!currentCell) return;
    const value = normalizeCellValue(currentCell, context);
    if (currentRow) currentRow[currentCell.column] = value;
    currentCell = null;
    captureKind = null;
    captureChunks = null;
  }

  return {
    rows,
    merges,
    open(name, attributes) {
      if (name === "row") {
        currentRowNumber = Number(attributes.r || rows.length + 1);
        currentRow = [];
        rows[currentRowNumber - 1] = currentRow;
        return;
      }
      if (name === "c") {
        const reference = attributes.r || "";
        const column = reference ? columnIndexFromReference(reference) : (currentRow ? currentRow.length : 0);
        currentCell = {
          reference,
          column,
          type: attributes.t || "n",
          style: Number(attributes.s || 0),
          raw: "",
          textParts: [],
        };
        return;
      }
      if (name === "v" && currentCell) {
        captureKind = "raw";
        captureChunks = [];
        return;
      }
      if (name === "t" && currentCell) {
        captureKind = "text";
        captureChunks = [];
        return;
      }
      if (name === "mergeCell" && attributes.ref) {
        merges.push(parseMergeRange(attributes.ref));
      }
    },
    text(start, end, sourceBuffer) {
      if (!captureKind || !captureChunks) return;
      if (captureKind === "raw") captureChunks.push(sourceBuffer.subarray(start, end));
      else captureChunks.push(sourceBuffer.toString("utf8", start, end));
    },
    close(name) {
      if (name === "v" && currentCell && captureKind === "raw") {
        currentCell.raw = Buffer.concat(captureChunks || []).toString("utf8");
        captureKind = null;
        captureChunks = null;
        return;
      }
      if (name === "t" && currentCell && captureKind === "text") {
        currentCell.textParts.push(decodeXmlText((captureChunks || []).join("")));
        captureKind = null;
        captureChunks = null;
        return;
      }
      if (name === "c") {
        finalizeCell();
        return;
      }
      if (name === "row") {
        currentRow = null;
        return;
      }
    },
  };
}

function parseWorksheet(buffer, context) {
  const visitor = createWorksheetVisitor(context);
  walkXml(buffer, visitor);
  return { rows: visitor.rows, merges: visitor.merges };
}

class WorksheetRowStream {
  constructor(context) {
    this.context = context;
    this.rows = [];
    this.merges = [];
    this.pending = Buffer.alloc(0);
    this.wantedColumns = null;
  }

  push(chunk) {
    const incoming = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    this.pending = this.pending.length ? Buffer.concat([this.pending, incoming]) : incoming;
    this.processRows();
  }

  parseEmptyRow(openingTag) {
    const attributes = parseAttributes(openingTag);
    const rowNumber = Number(attributes.r || this.rows.length + 1);
    this.rows[rowNumber - 1] = [];
  }

  parseRowBlock(block) {
    const latin1 = block.toString("latin1");
    const openingMatch = /^<row\b([^>]*)>/.exec(latin1);
    const rowNumberMatch = ROW_NUMBER_ATTRIBUTE.exec(openingMatch ? openingMatch[1] : "");
    const rowNumber = Number(rowNumberMatch ? rowNumberMatch[1] : this.rows.length + 1);
    const row = [];
    this.rows[rowNumber - 1] = row;

    CELL_PATTERN.lastIndex = 0;
    let cellMatch;
    while ((cellMatch = CELL_PATTERN.exec(latin1)) !== null) {
      const attributesText = cellMatch[1] || "";
      const referenceMatch = CELL_REFERENCE_ATTRIBUTE.exec(attributesText);
      const reference = referenceMatch ? referenceMatch[1] : "";
      const column = reference ? columnIndexFromReference(reference) : row.length;
      if (this.wantedColumns && rowNumber > 1 && !this.wantedColumns.has(column)) {
        row[column] = null;
        continue;
      }
      let raw = "";
      const textParts = [];
      const innerRange = cellMatch.indices ? cellMatch.indices[2] : null;

      if (innerRange) {
        const innerStart = innerRange[0];
        const inner = latin1.slice(innerRange[0], innerRange[1]);
        const valueMatch = CELL_VALUE_PATTERN.exec(inner);
        if (valueMatch && valueMatch.indices && valueMatch.indices[1]) {
          const [valueStart, valueEnd] = valueMatch.indices[1];
          raw = decodeXmlText(block.toString("utf8", innerStart + valueStart, innerStart + valueEnd));
        }

        const inlineMatch = CELL_INLINE_PATTERN.exec(inner);
        if (inlineMatch && inlineMatch.indices && inlineMatch.indices[1]) {
          const [contentStartOffset, contentEndOffset] = inlineMatch.indices[1];
          const contentStart = innerStart + contentStartOffset;
          const content = inner.slice(contentStartOffset, contentEndOffset);
          CELL_TEXT_PATTERN.lastIndex = 0;
          let textMatch;
          while ((textMatch = CELL_TEXT_PATTERN.exec(content)) !== null) {
            if (textMatch.indices && textMatch.indices[1]) {
              const [textStart, textEnd] = textMatch.indices[1];
              textParts.push(decodeXmlText(block.toString("utf8", contentStart + textStart, contentStart + textEnd)));
            }
          }
        }
      }

      const typeMatch = CELL_TYPE_ATTRIBUTE.exec(attributesText);
      const styleMatch = CELL_STYLE_ATTRIBUTE.exec(attributesText);
      const cell = {
        type: typeMatch ? typeMatch[1] : "n",
        style: styleMatch ? Number(styleMatch[1]) : 0,
        raw,
        textParts,
      };
      row[column] = normalizeCellValue(cell, this.context);
    }

    if (rowNumber === 1 && this.context.wantedHeaders) {
      this.wantedColumns = new Set();
      for (const wantedHeader of this.context.wantedHeaders) {
        const column = findHeaderColumn(row, [wantedHeader]);
        if (column >= 0) this.wantedColumns.add(column);
      }
      if (this.wantedColumns.size === 0) this.wantedColumns = null;
    }
  }

  processRows() {
    for (;;) {
      const rowStart = this.pending.indexOf("<row");
      if (rowStart === -1) return;
      const tagEnd = this.pending.indexOf(0x3e, rowStart);
      if (tagEnd === -1) {
        this.pending = this.pending.subarray(rowStart);
        return;
      }
      const openingTag = this.pending.toString("latin1", rowStart, tagEnd + 1);
      if (openingTag.endsWith("/>")) {
        this.parseEmptyRow(openingTag);
        this.pending = this.pending.subarray(tagEnd + 1);
        continue;
      }
      const rowEnd = this.pending.indexOf("</row>", tagEnd);
      if (rowEnd === -1) {
        this.pending = this.pending.subarray(rowStart);
        return;
      }
      const block = this.pending.subarray(rowStart, rowEnd + 6);
      this.parseRowBlock(block);
      this.pending = this.pending.subarray(rowEnd + 6);
    }
  }

  end() {
    const text = this.pending.toString("utf8");
    const mergePattern = /<mergeCell\b[^>]*?\bref="([^"]+)"[^>]*?\/?>/g;
    let match;
    while ((match = mergePattern.exec(text)) !== null) {
      this.merges.push(parseMergeRange(decodeXmlText(match[1])));
    }
    this.pending = Buffer.alloc(0);
  }
}

function fillMergedRanges(sheet) {
  let filledCells = 0;
  const missingTopValues = [];

  for (const merge of sheet.merges) {
    const topRow = sheet.rows[merge.startRow];
    const topValue = topRow ? topRow[merge.startColumn] : undefined;
    if (topValue === undefined || topValue === null || topValue === "") {
      missingTopValues.push(merge.ref);
    }
    for (let row = merge.startRow; row <= merge.endRow; row += 1) {
      if (!Array.isArray(sheet.rows[row])) sheet.rows[row] = [];
      for (let column = merge.startColumn; column <= merge.endColumn; column += 1) {
        sheet.rows[row][column] = topValue;
      }
      filledCells += merge.endColumn - merge.startColumn + 1;
    }
  }

  return { rangeCount: sheet.merges.length, filledCells, missingTopValues };
}

function rowsToArray(sheet) {
  return Array.from({ length: sheet.rows.length }, (_, rowIndex) => {
    const row = sheet.rows[rowIndex];
    const length = Array.isArray(row) ? row.length : 0;
    return Array.from({ length }, (_, columnIndex) =>
      row && Object.prototype.hasOwnProperty.call(row, columnIndex) ? row[columnIndex] : null
    );
  });
}

function findHeaderColumn(headers, candidates) {
  for (let index = 0; index < headers.length; index += 1) {
    const header = calendarText(headers[index]);
    if (candidates.some((candidate) => header.includes(candidate))) return index;
  }
  return -1;
}

async function inflateZipEntry(zip, name, parser, options = {}) {
  if (options.stream === false) {
    const buffer = zip.read(name);
    parser.push(buffer);
    parser.end();
    return;
  }

  const { entry, data } = zip.readRaw(name);
  if (entry.method === 0) {
    parser.push(Buffer.from(data));
    parser.end();
    return;
  }
  if (entry.method !== 8) {
    throw new Error(`unsupported ZIP compression method ${entry.method} for ${name}`);
  }

  await new Promise((resolve, reject) => {
    const inflate = zlib.createInflateRaw({ chunkSize: 1024 * 1024 });
    inflate.on("data", (chunk) => parser.push(chunk));
    inflate.on("end", () => {
      try {
        parser.end();
        resolve();
      } catch (error) {
        reject(error);
      }
    });
    inflate.on("error", reject);
    inflate.end(data);
  });
}

async function readReconciliation(filePathOrBuffer, options = {}) {
  const inputBuffer = Buffer.isBuffer(filePathOrBuffer)
    ? filePathOrBuffer
    : fs.readFileSync(filePathOrBuffer);
  const zip = new ZipArchive(inputBuffer);
  const styles = zip.has("xl/styles.xml") ? parseStyles(zip.read("xl/styles.xml")) : { dateStyles: new Set() };
  const sharedStrings = zip.has("xl/sharedStrings.xml") ? parseSharedStrings(zip.read("xl/sharedStrings.xml")) : [];
  const workbook = parseWorkbookMetadata(zip);
  const context = {
    sharedStrings,
    dateStyles: styles.dateStyles,
    date1904: Boolean(options.date1904),
    dateMode: options.dateMode || "calendar",
    preserveLongIntegers: options.preserveLongIntegers !== false,
    wantedHeaders: Array.isArray(options.projection) ? options.projection : null,
  };

  const sheets = [];
  for (const metadata of workbook.sheets) {
    const parser = new WorksheetRowStream(context);
    await inflateZipEntry(zip, metadata.target, parser, options);
    const parsed = { rows: parser.rows, merges: parser.merges };
    const mergeFill = options.fillMerges === false ? null : fillMergedRanges(parsed);
    sheets.push({ ...metadata, ...parsed, mergeFill });
  }

  zip.releaseBuffer();

  const primarySheet = sheets[0] || null;
  const headers = primarySheet && primarySheet.rows[0] ? primarySheet.rows[0] : [];
  const idColumn = options.idColumn === undefined
    ? findHeaderColumn(headers, ["单号", "订单号", "单据号", "订单编号", "编号", "orderNo", "orderId", "id"])
    : options.idColumn;
  const dateColumn = options.dateColumn === undefined
    ? findHeaderColumn(headers, ["日期", "时间", "date", "time"])
    : options.dateColumn;

  return {
    filePath: Buffer.isBuffer(filePathOrBuffer) ? null : filePathOrBuffer,
    bytes: inputBuffer.length,
    sheets,
    headers,
    idColumn,
    dateColumn,
  };
}

function auditReconciliation(book, expected = {}) {
  const errors = [];
  const sheet = expected.sheetName
    ? book.sheets.find((item) => item.name === expected.sheetName)
    : book.sheets.find((item) => item.name === "对账明细") || book.sheets[0];
  if (!sheet) {
    return { ok: false, errors: ["workbook contains no worksheet"], checks: {} };
  }

  const rows = expected.rows || sheet.rows;
  const header = rows[0] || [];
  const idColumn = expected.idColumn === undefined ? book.idColumn : expected.idColumn;
  const dateColumn = expected.dateColumn === undefined ? book.dateColumn : expected.dateColumn;
  const sampleSize = expected.sampleSize || 1000;

  if (idColumn < 0) errors.push("单号列未识别");
  if (dateColumn < 0) errors.push("日期列未识别");

  const idValues = [];
  const idDistinct = new Set();
  const malformedIds = [];
  for (let rowIndex = 1; rowIndex <= sampleSize && rowIndex < rows.length; rowIndex += 1) {
    const value = rows[rowIndex] && rows[rowIndex][idColumn];
    const text = calendarText(value);
    idValues.push(text);
    idDistinct.add(text);
    if (!/^\d{18}$/.test(text)) malformedIds.push({ row: rowIndex + 1, value: text });
  }
  if (malformedIds.length) errors.push(`18位单号格式错误 ${malformedIds.length} 个`);
  if (idDistinct.size !== sampleSize) errors.push(`前${sampleSize}个单号只有 ${idDistinct.size} 个不同值`);
  if (Array.isArray(expected.expectedIds)) {
    expected.expectedIds.forEach((expectedId, index) => {
      if (idValues[index] !== String(expectedId)) {
        errors.push(`第${index + 1}个单号不匹配：expected=${expectedId} actual=${idValues[index]}`);
      }
    });
  }

  const dateValues = [];
  const serialDates = [];
  const specialDates = [];
  for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
    const value = rows[rowIndex] && rows[rowIndex][dateColumn];
    if (value === null || value === undefined || value === "") continue;
    const text = calendarText(value);
    dateValues.push({ row: rowIndex + 1, text, value });
    if (/^[+-]?\d+(?:\.\d+)?$/.test(text)) serialDates.push({ row: rowIndex + 1, value: text });
    if (text.startsWith("1900-02-28") || text.startsWith("1900-02-29")) {
      specialDates.push({ row: rowIndex + 1, text });
    }
  }
  if (serialDates.length) errors.push(`日期列仍有 ${serialDates.length} 个序列号`);
  if (expected.expectedSpecialDates) {
    for (const expectedSpecial of expected.expectedSpecialDates) {
      const found = specialDates.some((item) => item.text.startsWith(expectedSpecial.prefix));
      if (!found) errors.push(`缺少1900特殊日期 ${expectedSpecial.prefix}`);
    }
  }
  if (Array.isArray(expected.expectedDatePrefixes)) {
    expected.expectedDatePrefixes.forEach((prefix, index) => {
      const actual = dateValues[index] && dateValues[index].text;
      if (!actual || !actual.startsWith(prefix)) {
        errors.push(`第${index + 1}个日期不匹配：expectedPrefix=${prefix} actual=${actual}`);
      }
    });
  }

  let mergeCellCount = 0;
  const emptyMergeCells = [];
  const mergeReports = [];
  for (const mergeSheet of book.sheets) {
    for (const merge of mergeSheet.merges) {
      let nonEmpty = 0;
      const area = (merge.endRow - merge.startRow + 1) * (merge.endColumn - merge.startColumn + 1);
      mergeCellCount += area;
      const topText = calendarText(mergeSheet.rows[merge.startRow] && mergeSheet.rows[merge.startRow][merge.startColumn]);
      for (let row = merge.startRow; row <= merge.endRow; row += 1) {
        for (let column = merge.startColumn; column <= merge.endColumn; column += 1) {
          const text = calendarText(mergeSheet.rows[row] && mergeSheet.rows[row][column]);
          if (text) nonEmpty += 1;
          else emptyMergeCells.push({ sheet: mergeSheet.name, ref: merge.ref, row: row + 1, column: column + 1 });
        }
      }
      mergeReports.push({ sheet: mergeSheet.name, ref: merge.ref, area, nonEmpty, topText });
      if (nonEmpty !== area) errors.push(`合并区 ${mergeSheet.name}!${merge.ref} 有 ${area - nonEmpty} 个空格`);
    }
  }
  if (expected.expectedMergeCellCount !== undefined && mergeCellCount !== expected.expectedMergeCellCount) {
    errors.push(`合并单元格总数 ${mergeCellCount}，期望 ${expected.expectedMergeCellCount}`);
  }

  return {
    ok: errors.length === 0,
    errors,
    checks: {
      sheet: sheet.name,
      rowCount: rows.length - (rows[0] ? 1 : 0),
      idColumn,
      dateColumn,
      idSampleCount: idValues.length,
      idDistinct: idDistinct.size,
      malformedIds: malformedIds.slice(0, 10),
      dateCount: dateValues.length,
      serialDateCount: serialDates.length,
      specialDates,
      mergeCellCount,
      emptyMergeCellCount: emptyMergeCells.length,
      emptyMergeCells: emptyMergeCells.slice(0, 20),
      mergeReports,
    },
  };
}

module.exports = {
  ExcelCalendarDate,
  excelSerialToCalendar,
  calendarText,
  ZipArchive,
  parseStyles,
  parseSharedStrings,
  parseWorkbookMetadata,
  parseWorksheet,
  createWorksheetVisitor,
  WorksheetRowStream,
  fillMergedRanges,
  rowsToArray,
  findHeaderColumn,
  readReconciliation,
  auditReconciliation,
};
