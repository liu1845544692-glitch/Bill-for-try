// 回归测试：使用 node:test 与临时数据库（不触碰真实 account.db）
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// 必须在 require 任何模型之前设置临时数据库路径
const TMP_DB = path.join(os.tmpdir(), `bill-test-${Date.now()}.db`);
process.env.BILL_DB_PATH = TMP_DB;

const app = require('../app');
const { getDB } = require('../models/db');
const dailyBill = require('../models/dailyBill');
const billItem = require('../models/billItem');
const batchEntry = require('../models/batchEntry');
const { getSummaryData } = require('../utils/summaryQuery');

let server;
let base;

before(async () => {
  // 启动临时服务器（随机端口）
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  // 清理临时数据库文件
  for (const f of [TMP_DB, TMP_DB + '-wal', TMP_DB + '-shm']) {
    if (fs.existsSync(f)) fs.unlinkSync(f);
  }
});

const req = (method, url, body) =>
  fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  }).then(async (r) => ({ status: r.status, data: await r.json().catch(() => null) }));

function getSubByName(name) {
  const db = getDB();
  return db.prepare('SELECT * FROM subcategories WHERE name = ?').get(name);
}

test('无效日期不会创建账单', async () => {
  const r1 = await req('GET', '/api/bills/not-a-date');
  assert.strictEqual(r1.status, 400);

  const r2 = await req('GET', '/api/bills/2026-02-30');
  assert.strictEqual(r2.status, 400);

  const db = getDB();
  const cnt = db.prepare('SELECT COUNT(*) as c FROM daily_bills').get().c;
  // 不应新增账单
  assert.strictEqual(cnt, 0);
});

test('GET 查询不存在的日期不会创建空账单', async () => {
  const r = await req('GET', '/api/bills/2025-01-01');
  assert.strictEqual(r.status, 404);
  const db = getDB();
  const bill = db.prepare('SELECT * FROM daily_bills WHERE bill_date = ?').get('2025-01-01');
  assert.strictEqual(bill, undefined);
});

test('跨日期 itemId 无法修改', async () => {
  // 先创建 2025-06-01 账单，取一个明细 id
  await req('POST', '/api/bills/2025-06-01');
  const db = getDB();
  const bill = db.prepare('SELECT * FROM daily_bills WHERE bill_date = ?').get('2025-06-01');
  const item = db.prepare('SELECT * FROM bill_items WHERE bill_id = ? LIMIT 1').get(bill.id);

  // 用另一日期去改这个 item
  const r = await req('PUT', `/api/bills/2025-06-02/items/${item.id}`, { note: 'hack' });
  assert.strictEqual(r.status, 404);

  // 原明细未变
  const after = db.prepare('SELECT * FROM bill_items WHERE id = ?').get(item.id);
  assert.strictEqual(after.note, null);
});

test('旧页面批量保存不会覆盖新增批次的合计', async () => {
  // 创建日期账单
  await req('POST', '/api/bills/2025-06-03');
  const db = getDB();
  const bill = db.prepare('SELECT * FROM daily_bills WHERE bill_date = ?').get('2025-06-03');
  const sub = getSubByName('铜');
  const item = db.prepare('SELECT * FROM bill_items WHERE bill_id = ? AND subcategory_id = ?').get(bill.id, sub.id);

  // 新增批次 50kg / 500元
  const add = await req('POST', `/api/bills/2025-06-03/items/${item.id}/batches`, { name: '批次A', weight: 50, amount: 500 });
  assert.strictEqual(add.status, 200);
  assert.strictEqual(add.data.batch.weight, 50);

  // 模拟旧页面：A 标签页加载旧数据（weight=0），保存其它备注
  const save = await req('PUT', `/api/bills/2025-06-03`, {
    items: [{ id: item.id, weight: 0, amount: 0, note: '备注测试' }]
  });
  assert.strictEqual(save.status, 200);

  // 批次合计不应被覆盖
  const itemAfter = db.prepare('SELECT * FROM bill_items WHERE id = ?').get(item.id);
  assert.strictEqual(itemAfter.weight, 50, '重量应是批次合计 50');
  assert.strictEqual(itemAfter.amount, 500, '金额应是批次合计 500');
  // 备注正常保存
  assert.strictEqual(itemAfter.note, '备注测试');

  // 账单总计同步
  const billAfter = db.prepare('SELECT * FROM daily_bills WHERE id = ?').get(bill.id);
  assert.strictEqual(billAfter.purchase_total_weight, 50);
  assert.strictEqual(billAfter.purchase_total_amount, 500);
});

test('只有备注的分类不会被永久删除', async () => {
  // 创建日期账单并给某小分类只写备注
  await req('POST', '/api/bills/2025-06-04');
  const db = getDB();
  const bill = db.prepare('SELECT * FROM daily_bills WHERE bill_date = ?').get('2025-06-04');
  const sub = getSubByName('油费');
  const item = db.prepare('SELECT * FROM bill_items WHERE bill_id = ? AND subcategory_id = ?').get(bill.id, sub.id);
  await req('PUT', `/api/bills/2025-06-04/items/${item.id}`, { note: '只写备注，无重量金额' });

  // 尝试删除该小分类（前端传 has_data=false 也无效）
  const r = await req('DELETE', `/api/categories/subcategories/${sub.id}`);
  // 服务端复查：有备注 → 停用而非删除
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.data.action, 'deactivated');

  const subAfter = db.prepare('SELECT * FROM subcategories WHERE id = ?').get(sub.id);
  assert.ok(subAfter, '小分类不应被删除');
  assert.strictEqual(subAfter.is_active, 0);
});

test('批次增删改后，明细合计与账单总计一致', async () => {
  // 创建日期账单
  await req('POST', '/api/bills/2025-06-05');
  const db = getDB();
  const bill = db.prepare('SELECT * FROM daily_bills WHERE bill_date = ?').get('2025-06-05');
  const sub = getSubByName('铝');
  const item = db.prepare('SELECT * FROM bill_items WHERE bill_id = ? AND subcategory_id = ?').get(bill.id, sub.id);

  // 加两个批次
  await req('POST', `/api/bills/2025-06-05/items/${item.id}/batches`, { name: 'A', weight: 10, amount: 100 });
  const b2 = await req('POST', `/api/bills/2025-06-05/items/${item.id}/batches`, { name: 'B', weight: 20, amount: 200 });

  const itemAfter = db.prepare('SELECT * FROM bill_items WHERE id = ?').get(item.id);
  assert.strictEqual(itemAfter.weight, 30);
  assert.strictEqual(itemAfter.amount, 300);

  // 修改批次 B 为 5/50
  const bid = b2.data.batch.id;
  await req('PUT', `/api/bills/2025-06-05/items/${item.id}/batches/${bid}`, { name: 'B', weight: 5, amount: 50 });
  const itemAfter2 = db.prepare('SELECT * FROM bill_items WHERE id = ?').get(item.id);
  assert.strictEqual(itemAfter2.weight, 15);
  assert.strictEqual(itemAfter2.amount, 150);

  // 删除批次 A
  const batches = batchEntry.getBatchesByItemId(item.id);
  const bidA = batches.find(b => b.name === 'A').id;
  await req('DELETE', `/api/bills/2025-06-05/items/${item.id}/batches/${bidA}`);
  const itemAfter3 = db.prepare('SELECT * FROM bill_items WHERE id = ?').get(item.id);
  assert.strictEqual(itemAfter3.weight, 5);
  assert.strictEqual(itemAfter3.amount, 50);

  // 账单总计一致
  const billAfter = db.prepare('SELECT * FROM daily_bills WHERE id = ?').get(bill.id);
  assert.strictEqual(billAfter.purchase_total_weight, 5);
  assert.strictEqual(billAfter.purchase_total_amount, 50);
});

test('Excel 汇总导出仍能生成有效的 xlsx 文件', async () => {
  const resp = await fetch(base + '/api/data/export-summary?mode=range&start=2025-06-01&end=2025-06-30');
  assert.strictEqual(resp.status, 200);
  const buf = Buffer.from(await resp.arrayBuffer());
  // xlsx 是 zip 容器，文件头应为 PK
  assert.strictEqual(buf[0], 0x50); // 'P'
  assert.strictEqual(buf[1], 0x4b); // 'K'
  assert.ok(buf.length > 1000, 'xlsx 不应为空');

  // 指定日期模式也应正常
  const resp2 = await fetch(base + '/api/data/export-summary?mode=dates&dates=2025-06-05');
  assert.strictEqual(resp2.status, 200);
});

test('批次接口拒绝无效数值', async () => {
  await req('POST', '/api/bills/2025-06-06');
  const db = getDB();
  const bill = db.prepare('SELECT * FROM daily_bills WHERE bill_date = ?').get('2025-06-06');
  const sub = getSubByName('铜');
  const item = db.prepare('SELECT * FROM bill_items WHERE bill_id = ? AND subcategory_id = ?').get(bill.id, sub.id);

  // 12abc 这种部分可解析输入
  const r1 = await req('POST', `/api/bills/2025-06-06/items/${item.id}/batches`, { name: 'X', weight: '12abc', amount: 1 });
  assert.strictEqual(r1.status, 400);

  // 负数
  const r2 = await req('POST', `/api/bills/2025-06-06/items/${item.id}/batches`, { name: 'X', weight: -5, amount: 1 });
  assert.strictEqual(r2.status, 400);

  // 重量金额同时为 0
  const r3 = await req('POST', `/api/bills/2025-06-06/items/${item.id}/batches`, { name: 'X', weight: 0, amount: 0 });
  assert.strictEqual(r3.status, 400);
});

test('批次可不填名称，名称存为空字符串', async () => {
  await req('POST', '/api/bills/2025-06-07');
  const db = getDB();
  const bill = db.prepare('SELECT * FROM daily_bills WHERE bill_date = ?').get('2025-06-07');
  const sub = getSubByName('铜');
  const item = db.prepare('SELECT * FROM bill_items WHERE bill_id = ? AND subcategory_id = ?').get(bill.id, sub.id);

  const r = await req('POST', `/api/bills/2025-06-07/items/${item.id}/batches`, { weight: 12, amount: 120 });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.data.batch.name, '');

  // 明细合计仍以批次为准正确重算
  const itemAfter = db.prepare('SELECT * FROM bill_items WHERE id = ?').get(item.id);
  assert.strictEqual(itemAfter.weight, 12);
  assert.strictEqual(itemAfter.amount, 120);
});
