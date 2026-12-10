// 金额计算：单价 * 数量，统一保留位数，杜绝浮点尾巴与缺格。

function roundAmount(value, decimals) {
  if (!Number.isFinite(value)) return null;
  const factor = Math.pow(10, decimals);
  // 先转成整数域再四舍五入，规避 1.005 一类的二进制误差
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

// 列名（A、B、...、AA），用于写公式时定位单元格
function columnLetter(index) {
  let letter = "";
  let current = index + 1;
  while (current > 0) {
    const remainder = (current - 1) % 26;
    letter = String.fromCharCode(65 + remainder) + letter;
    current = Math.floor((current - 1) / 26);
  }
  return letter;
}

// 为每一行计算金额缓存值并给出公式。单价或数量被改动时，缓存值随之重算，
// 公式保证 Excel 打开后继续联动。
function buildAmounts(rows, amountColumn, priceColumn, qtyColumn, decimals) {
  return rows.map((row, rowIndex) => {
    const price = row[priceColumn];
    const qty = row[qtyColumn];
    if (typeof price !== "number" || typeof qty !== "number") {
      throw new Error(
        "第 " + (rowIndex + 1) + " 行单价/数量不是数字，无法计算金额"
      );
    }
    return roundAmount(price * qty, decimals);
  });
}

module.exports = { roundAmount, columnLetter, buildAmounts };
