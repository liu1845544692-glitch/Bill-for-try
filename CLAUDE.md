# Bill — 废品回收记账系统

个人自用的废品回收站 / 收货站日常账本管理 Web 应用。单机本地部署，通过浏览器访问。

## 技术栈

- **Node.js**（CommonJS）+ **Express 5**
- **better-sqlite3**（同步 API，SQLite，WAL 模式）
- **EJS** 模板 + **Bootstrap 5.3**（CDN）+ 少量自定义 CSS
- **exceljs**（Excel 汇总导出）
- 测试：**node:test**（Node 内置，无额外框架）

## 快速开始

```bash
npm install        # 安装依赖
npm start          # 启动，默认 http://127.0.0.1:18777
npm test           # 运行回归测试（临时数据库，不碰真实数据）
```

环境变量：

| 变量 | 作用 | 默认 |
|---|---|---|
| `HOST` | 监听地址 | `127.0.0.1` |
| `PORT` | 监听端口 | `18777` |
| `BILL_DB_PATH` | 数据库文件路径（测试用） | `data/account.db` |

## 核心架构

### 入口文件

- **`server.js`**：入口，读取 `HOST`/`PORT` 并 `listen`。
- **`app.js`**：Express app（与 listen 分离，便于测试引用），注册路由与页面。

### 目录结构

```
app.js                 Express app（路由 + 页面）
server.js              启动入口
models/                数据库模型层（db.js + 各业务模型）
routes/                API 路由
views/                 EJS 页面（today/history/summary/categories/data + partials）
public/css/style.css   全局样式（Google Material 风格）
public/js/datepicker.js 自定义日期选择器
utils/                 date（日期校验/格式化）、summaryQuery（汇总SQL）、excelExport、uuid
test/regression.test.js 回归测试
data/account.db        SQLite 数据库（WAL）
```

## 数据库结构（`data/account.db`）

5 张表，均在 `models/db.js` 初始化：

| 表 | 关键字段 | 说明 |
|---|---|---|
| `categories` | name, category_type, is_active, sort_order | 大分类。`category_type ∈ ('purchase_expense','operation_expense','sales_income')` |
| `subcategories` | name, category_id, is_active, sort_order | 小分类，挂在某大分类下 |
| `daily_bills` | bill_date(UNIQUE), 各类型总额, note | 每天一张账单 |
| `bill_items` | bill_id, category_id, subcategory_id, item_type, weight, amount, note, is_visible | 账单明细。`UNIQUE(bill_id, subcategory_id)`（每天每小分类一行） |
| `batch_entries` | bill_item_id, name, weight, amount | 收货明细的批次记录 |

`db.js` 的 `getDB()` 首次调用时初始化表 + 播种默认分类（金属/纸类/塑料等）。

## 三类账目（业务核心）

- **收货支出 `purchase_expense`**：收购废品支出。**同时记录重量和金额**，支持**批次管理**（`batch_entries`）。明细的重量/金额由批次合计得出（见下方一致性规则）。
- **运营支出 `operation_expense`**：经营开销（生活/油费/人工/维修等），只记金额。
- **卖货收入 `sales_income`**：卖出废品收入，只记金额。

## API 路由

### `/api/categories`
- `GET /` 分类列表（含 has_data 标记）
- `POST /` 新增大分类（**同类型下重名拒绝**）
- `POST /sort` 保存大分类排序（数组下标即 sort_order）
- `PUT /:id` 改分类 / 启用 / 停用
- `DELETE /:id` **删除大分类**：无数据→级联彻底删；有数据→自动转停用（保护历史）
- `POST /:id/subcategories` 新增小分类（**同一大分类下重名拒绝**）
- `POST /subcategories/sort` 保存小分类排序
- `PUT /subcategories/:id` 改 / 启用 / 停用小分类
- `DELETE /subcategories/:id` **删除小分类**：无数据→删；有数据→停用；不存在→404

### `/api/bills`
- `GET /` 所有账单日期列表
- `GET /:date` **只查询**，不自动创建；不存在 → 404；无效日期 → 400
- `POST /:date` 创建/确保账单存在（生成当天所有活跃小分类的空明细）
- `PUT /:date` 批量保存明细（`{ items: [{id, weight, amount, note}] }`）
- `PUT /:date/items/:itemId` 更新单条（校验归属，itemId 必须属于该日期账单）
- `PUT /:date/items/:itemId/toggle-visibility` 隐藏/显示（有数据/批次时禁止隐藏）
- `GET/POST/PUT/DELETE /:date/items/:itemId/batches[/:batchId]` 批次管理

### `/api/summary`
- `GET /?start=&end=` 区间汇总（收货/运营/卖货分组合计 + 四类总计）

### `/api/data`
- `GET /export-summary?mode=range&start=&end=` 或 `?mode=dates&dates=&dates=` — Excel 汇总导出

## 关键业务规则（改动时务必保持）

1. **批次与明细一致性**：存在 `batch_entries` 的收货明细，**批次合计是服务端唯一可信来源**。批量保存时忽略客户端提交的重量/金额（只保存备注等文本字段），保存后在同一事务内重算批次合计并更新账单总计。批次增删改 + 明细重算 + 账单总计更新必须在**同一事务**内完成。
2. **隐藏校验**：有数据（重量/金额非零）或存在批次记录的收货明细**禁止隐藏**；其它类型有金额也禁止隐藏。
3. **删除保护**：有数据（重量/金额/备注非空/存在批次）的大小分类**不能彻底删除**，只能停用。删除前服务端复查，不信任前端状态。
4. **重名校验**：同一 `category_type` 下大分类不能重名；同一大分类下小分类不能重名；**不同大分类之间的同名小分类允许**。
5. **日期校验**：所有日期参数必须是真实有效的 `YYYY-MM-DD`（拒绝 `2026-02-30`、`not-a-date`）。`GET` 只查不建。
6. **归属校验**：更新/隐藏明细时，`itemId` 必须属于 URL 指定日期的账单，否则 404/400。
7. **金额/重量数值**：必须是有限数字，拒绝 `NaN`、`Infinity`、`12abc` 这类部分可解析输入（用 `Number()` 而非 `parseFloat()` 校验）。

## 前端注意事项（重构 UI 时务必遵守）

- 页面 JS 大量依赖 DOM **id、class、data-*、onclick**。改 HTML 时不要删除/修改这些绑定。
  - 关键 id：`billDate`/`startDate`/`endDate`/`pageTitle`/`purchaseExpenseArea`/`operationExpenseArea`/`salesIncomeArea`/`purchaseSummary`/`operationSummary`/`salesSummary`/各总计 span/`batchManageModal`/`batchListArea`/`batchAddName`/`batchAddWeight`/`batchAddAmount`/`toggleHiddenBtn` 等。
  - 分类页 JS 依赖：`.cat-card`/`.cat-header`/`.cat-caret`/`.sub-list`/`.sub-item`/`.drag-handle`/`.sub-list-wrapper`/`data-id`/`draggable`。
  - onclick：`loadBill`/`saveBill`/`hideItem`/`showItem`/`openBatchManageModal`/`doAddBatch`/`editCategory`/`toggleCategory`/`deleteCategory`/`deleteSubcategory`/`showAddSub` 等。
- **特殊字符**：所有渲染到 HTML 的用户内容（备注、分类名、批次名）必须经过 `escapeHtml`（转义 `& < > " '` 五字符），防止属性注入/截断。
- **日期选择器**：`public/js/datepicker.js` 把 `input[type="date"]` 包成"透明 input + 显示层"（`.dp-wrap`/`.dp-display`），替代浏览器原生弹层。input 本身保留，value 仍是 `YYYY-MM-DD`，选中派发 `change` 触发原逻辑。改动时不要破坏 value 格式和 change 事件。
- 视觉风格是 Google Material：白底、`#0b57d0` 主色、8px 圆角、浅灰边框、Metric Card、无大面积彩色 header。

## 已知设计决策 / 注意事项

- **`GET /api/bills/:date` 不创建账单**：今日记账页会先 GET，404 时再 POST 创建；历史账单页 404 时只提示"该日期暂无账单"，不创建空账单。
- **备注列文字居中**、日期选择框显示"选择日期"占位（无值时），有值显示真实日期——均为自定义 UI 层，不影响数据。
- 数据库备份文件（`data/account-backup-*.db`）是删除/清空前自动生成的，不要删除。
- `npm test` 通过 `BILL_DB_PATH` 使用临时数据库，**不会污染真实 account.db**。测试覆盖：无效日期、GET 不建账单、跨日期归属、批次合计不被覆盖、备注保护、批次增删改一致性、Excel 导出有效性。

## 测试

```bash
npm test    # 运行 test/regression.test.js（8 个用例）
```

测试使用 `node:test` + 临时库，`before`/`after` 钩子负责启动临时 server 和清理。新增功能时建议补充对应用例（尤其涉及批次、删除保护、校验逻辑）。
