// 网页下载入口：零第三方依赖的 HTTP 服务。
// 导出动作直接调用与批处理相同的 lib/report.js，两条出口共用同一管线。

const http = require("http");
const fs = require("fs");
const path = require("path");
const { writeXlsx, writeCsv, fillTemplate, verifyAmounts } = require("./report");

const HTML_PATH = path.join(__dirname, "..", "demos", "web", "index.html");

function send(response, status, body, headers) {
  response.writeHead(status, headers || {});
  response.end(body);
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > 16 * 1024 * 1024) {
        reject(new Error("请求体超过 16MB 限制"));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

async function handleExport(request, response, url) {
  const raw = await readBody(request);
  const payload = JSON.parse(raw.toString("utf8"));
  const model = payload.model;
  if (!model) throw new Error("请求缺少 model 字段");

  const format = url.searchParams.get("format") === "csv" ? "csv" : "xlsx";
  let result;
  if (payload.template) {
    const templateBuffer = Buffer.from(payload.template, "base64");
    result = fillTemplate(templateBuffer, model);
  } else {
    result = writeXlsx(model);
  }

  if (format === "csv") {
    const csv = writeCsv(result.model || model);
    send(response, 200, csv, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition":
        'attachment; filename="report.csv"'
    });
    return;
  }

  const checked = verifyAmounts(model, result.buffer);
  response.setHeader("X-Amount-Cells", String(checked));
  send(response, 200, result.buffer, {
    "Content-Type":
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": 'attachment; filename="report.xlsx"',
    "Content-Length": result.buffer.length
  });
}

function createServer() {
  return http.createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    try {
      if (request.method === "GET" && url.pathname === "/") {
        const html = fs.readFileSync(HTML_PATH);
        send(response, 200, html, { "Content-Type": "text/html; charset=utf-8" });
        return;
      }
      if (request.method === "POST" && url.pathname === "/export") {
        await handleExport(request, response, url);
        return;
      }
      send(response, 404, "not found", { "Content-Type": "text/plain" });
    } catch (error) {
      send(response, 400, error.message, { "Content-Type": "text/plain; charset=utf-8" });
    }
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT || 8765);
  createServer().listen(port, () => {
    process.stdout.write("报表导出服务已启动: http://localhost:" + port + "\n");
  });
}

module.exports = { createServer };
