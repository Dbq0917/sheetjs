# 大批量对账工作簿读取

本目录在 SheetJS 0.18.12 入口之外，增加了一个零运行时依赖的流式 XLSX 核对层，专门处理题面中的四类问题：18 位单号精度、Excel 日期口径与时区、1900 虚构闰日、合并区填充，以及 20 万行、约 37.5 MB 文件的时间和内存上限。

## 一键验收

```bash
npm run verify:reconcile
```

该命令会：

1. 生成 `/tmp/feedback-reconcile/reconcile-200k.xlsx`，固定为 200,000 行、37,557,235 字节，并包含前 1,000 个连续 18 位单号、`44928.33333333333` 日期、序列号 59/60 的两个 1900 特殊日期，以及 `A1:AD40` 的 40×30 合并区。
2. 在三个独立 Node 子进程中执行流式投影读取和数组物化，按三轮中位数判定时间门槛，取最大峰值 RSS 判定内存门槛。
3. 逐位核对前 1,000 个单号、日期分量、时区一致性和 1,200 个合并格。
4. 在 `UTC`、`Asia/Shanghai`、`America/New_York` 三种时区下比较日期输出。
5. 写入 `artifacts/reconcile-report.json`，任一硬指标不满足则以非零状态退出。

最后一次完整执行 `npm run verify:reconcile`（重新生成夹具并跑三轮）的中位数为：载入 975.5 ms、摊成数组 63.8 ms、三轮最大峰值 RSS 321.1 MB；门槛分别是 1,800 ms、2,500 ms、350 MB。较早的安静轮次曾达到中位 801.7 ms、数组 54.3 ms、峰值 329.2 MB。共享机器上的其他扫描或安装任务会造成计时波动；可用 `RECONCILE_BENCH_RUNS=1 npm run verify:reconcile` 改为单轮，或用 `node scripts/verify-reconcile.js --no-generate --runs 5` 增加轮数。

## 命令行

```bash
node bin/reconcile-xlsx.js /path/to/workbook.xlsx --json
TZ=Asia/Shanghai node bin/reconcile-xlsx.js /path/to/workbook.xlsx --json
node bin/reconcile-xlsx.js /path/to/workbook.xlsx --all-columns
```

默认使用核对投影，只保留识别到的“单号/日期”列；`--all-columns` 读取并物化全部列。输出包含工作表、列索引、前五个单号和日期、1900 特殊日期、合并区覆盖数和审计结果。

## 编程接口

```js
const {
  readReconciliation,
  rowsToArray,
  auditReconciliation,
} = require("./lib/reconcile-xlsx");

const book = await readReconciliation("/path/to/workbook.xlsx", {
  projection: ["单号", "日期"],
});
const rows = rowsToArray(book.sheets[0]);
const report = auditReconciliation(book, {
  rows,
  sampleSize: 1000,
  expectedIds: rows.slice(1, 1001).map((row) => row[book.idColumn]),
  expectedSpecialDates: [
    { prefix: "1900-02-28" },
    { prefix: "1900-02-29" },
  ],
  expectedMergeCellCount: 1200,
});

console.log(report.ok, report.checks);
```

ESM 入口为 `lib/reconcile-xlsx.mjs`。恢复后的官方 `xlsx.js` 也在 `module.exports.Reconcile` 上暴露同一实现。

## 关键口径

- 18 位整数 XML 词法长度超过 15 位时保留原始十进制字符串，不先经过 `Number`，因此 `880123456789012001` 不会塌成 `880123456789012000`。
- 日期按 Excel 1900 日期系统的日历分量转换，不使用宿主时区做 `Date#getTime` 偏移。普通日期返回 `ExcelCalendarDate`，其 `toString()` 是文件中的名义 `YYYY-MM-DD HH:mm:ss`，`valueOf()` 仍是可排序的 Excel 序列号。
- 序列号 60 表示 Excel 虚构的 `1900-02-29`。JavaScript 原生 `Date` 无法表示该日，因此用 `ExcelCalendarDate.fakeLeapDay` 保留它，而不是归一化成 2 月 28 日或 3 月 1 日。
- 合并区解析 `mergeCell ref` 后，把左上格值写入区域内每个坐标；审计逐个检查 1,200 个格子的文本。
- ZIP 只建立中央目录索引并按需解压目标部件；工作表按 `<row>` 块流式处理，正则偏移基于 Latin1 字节区间，再从原始 UTF-8 Buffer 解码文本，避免正则切片持有整行 XML 父串。
- 投影模式跳过非核对列的值解码和驻留；合并区仍完整解析并填充。

## 文件

- `lib/zip-lite.js`：零依赖 ZIP 中央目录与 deflate/store 读取。
- `lib/zip-writer.js`：验收夹具使用的零依赖 ZIP 写入器。
- `lib/xml-lite.js`、`lib/xml-stream.js`：轻量 XML 扫描和跨块解析。
- `lib/calendar.js`：Excel 序列号、日历分量和虚构闰日处理。
- `lib/reconcile-xlsx.js`：工作簿读取、行块解析、合并填充、数组物化和审计。
- `scripts/generate-reconcile-fixture.js`：生成题面规模和边界条件的 XLSX 夹具。
- `scripts/bench-reconcile.js`：单进程性能、内存和正确性报告。
- `scripts/verify-reconcile.js`：一键生成、基准、时区矩阵和门槛判定。
- `bin/reconcile-xlsx.js`：命令行入口。
