const { columnLetter } = require("../lib/amount");

function buildModel(rowCount, overrides) {
  const rows = [];
  for (let index = 1; index <= rowCount; index++) {
    rows.push([index, "商品" + index, 12.3, index]);
  }
  const model = Object.assign(
    {
      title: "2024年Q1季度汇总",
      quarter: "2024Q1",
      sheetName: "季度报表",
      headers: ["序号", "商品", "单价", "数量", "金额"],
      rows,
      amount: { priceColumn: 2, qtyColumn: 3, decimals: 2 },
      cols: [{ wch: 8 }, { wch: 16 }, { wch: 12.3 }, { wch: 10 }, { wch: 14 }],
      rowHeights: [{ hpt: 22.5 }, { hpt: 20 }]
    },
    overrides
  );
  return model;
}

module.exports = { buildModel, columnLetter };
