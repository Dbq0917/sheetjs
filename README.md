> [!IMPORTANT]
> ### Thank you Clippy!
> 
> ### But our Sheet is in another Workbook!
>
> The new source repository URL is <https://git.sheetjs.com/sheetjs/sheetjs>.
> **SheetJS CE remains _truly open source_ under the Apache 2.0 License.**
>
> Issues should be raised at <https://git.sheetjs.com/sheetjs/sheetjs/issues>.
> Users can register directly or sign in with a valid GitHub account. Issues can
> also be raised at <https://sheetjs.com/chat>.
>
> Documentation is available at <https://docs.sheetjs.com>.
>
> Scripts and NodeJS modules are available at <https://cdn.sheetjs.com>.
>
> The [`master` branch](https://github.com/sheetjs/sheetjs/tree/master) branch
> of the `SheetJS/sheetjs` repository on GitHub includes all commits through
> `515d1c6f2e1d3ca422ee9198b177cfd926434936`.

The SheetJS Community Edition offers battle-tested open-source solutions for
extracting useful data from almost any complex spreadsheet and generating new
spreadsheets that will work with legacy and modern software alike.

[SheetJS Pro](https://sheetjs.com/pro) offers solutions beyond data processing:
Edit complex templates with ease; let out your inner Picasso with styling; make
custom sheets with images/graphs/PivotTables; evaluate formula expressions and
port calculations to web apps; automate common spreadsheet tasks, and much more!

## 季度报表统一导出

本仓库在 SheetJS 之上提供 `lib/` 统一导出管线，网页下载与凌晨批处理共用
同一份代码，同一份模型两边导出逐格（字节级）一致。规范与验收口径见
[`docs/EXPORT.md`](docs/EXPORT.md)。

- 网页入口：`npm start`，浏览器打开提示的本地地址
- 批处理：`npm run batch -- --input data.json [--template old.xlsx] --out r.xlsx [--csv r.csv]`
- 测试：`npm test`
- 示例模型与产物：`test_files/sample-model.json`、`test_files/sample-report.xlsx`

> [!NOTE]
> ### 💼 We're Hiring!
> 
> SheetJS is looking for US-based software developers to expand this project and
> related software libraries and tools. <https://sheetjs.com/careers> more info.

### Resources

- [Issue Tracker and Source Code](https://git.sheetjs.com/sheetjs/sheetjs/issues)

- [API and Usage Documentation](https://docs.sheetjs.com)

- [Downloadable Scripts and Modules](https://cdn.sheetjs.com)

### License

Please consult the attached LICENSE file for details.  All rights not explicitly
granted by the Apache 2.0 License are reserved by the Original Author.
