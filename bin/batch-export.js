#!/usr/bin/env node
// 凌晨批处理入口：读 JSON 数据（可选上一版 xlsx 模板），产出 xlsx / csv。
// 与网页下载共用 lib/report.js，输出逐格一致。

const fs = require("fs");
const path = require("path");
const { writeXlsx, writeCsv, fillTemplate, verifyAmounts } = require("../lib");

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) {
        args[key] = true;
      } else {
        args[key] = value;
        i++;
      }
    }
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv);
  if (!args.input || !args.out) {
    process.stderr.write(
      "用法: batch-export --input data.json [--template old.xlsx] --out report.xlsx [--csv report.csv]\n"
    );
    process.exit(2);
  }

  const model = JSON.parse(fs.readFileSync(path.resolve(args.input), "utf8"));
  let result;
  if (args.template) {
    const templateBuffer = fs.readFileSync(path.resolve(args.template));
    result = fillTemplate(templateBuffer, model);
  } else {
    result = writeXlsx(model);
  }

  const checked = verifyAmounts(model, result.buffer);
  fs.writeFileSync(path.resolve(args.out), result.buffer);

  if (args.csv) {
    const csvModel = args.template ? result.model : model;
    const csv = writeCsv(csvModel);
    fs.writeFileSync(path.resolve(args.csv), csv);
  }

  process.stdout.write(
    "导出完成: " + args.out + "，数据行 " + model.rows.length +
    "，金额校验 " + checked + " 格，文件 " + result.buffer.length + " 字节\n"
  );
}

main();
