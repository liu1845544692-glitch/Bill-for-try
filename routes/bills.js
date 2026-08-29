const express = require('express');
const router = express.Router();
const dailyBill = require('../models/dailyBill');
const billItem = require('../models/billItem');
const batchEntry = require('../models/batchEntry');
const { isValidDate, isPositiveInt } = require('../utils/date');

// 获取所有账单日期列表（必须在 /:date 之前）
router.get('/', (req, res) => {
  const bills = dailyBill.getAllBills();
  res.json(bills);
});

// 获取某天账单：只查询，不自动创建
router.get('/:date', (req, res) => {
  const { date } = req.params;
  if (!isValidDate(date)) return res.status(400).json({ error: '无效的日期格式' });

  const bill = dailyBill.getBillByDate(date);
  if (!bill) return res.status(404).json({ error: '该日期暂无账单' });

  const items = dailyBill.getBillItemsWithCategories(bill.id);
  res.json({ bill, items });
});

// 创建/确保某天账单存在，并生成该日期所有活跃小分类的空明细
router.post('/:date', (req, res) => {
  const { date } = req.params;
  if (!isValidDate(date)) return res.status(400).json({ error: '无效的日期格式' });

  const bill = dailyBill.getOrCreateBill(date);
  const items = dailyBill.getBillItemsWithCategories(bill.id);
  res.json({ bill, items });
});

// 保存某天所有明细
router.put('/:date', (req, res) => {
  const { date } = req.params;
  if (!isValidDate(date)) return res.status(400).json({ error: '无效的日期格式' });

  const { getDB } = require('../models/db');
  const db = getDB();

  const bill = dailyBill.getBillByDate(date);
  if (!bill) return res.status(404).json({ error: '账单不存在' });

  const { items } = req.body;
  db.transaction(() => {
    if (items && items.length > 0) {
      billItem.saveAllItems(bill.id, items);
    }
    dailyBill.updateBillTotals(bill.id);
  })();

  const updatedBill = dailyBill.getBillByDate(date);
  const updatedItems = dailyBill.getBillItemsWithCategories(bill.id);
  res.json({ bill: updatedBill, items: updatedItems });
});

// 更新单条明细（校验归属）
router.put('/:date/items/:itemId', (req, res) => {
  const { date } = req.params;
  const itemId = req.params.itemId;
  if (!isValidDate(date)) return res.status(400).json({ error: '无效的日期格式' });
  if (!isPositiveInt(itemId)) return res.status(400).json({ error: '无效的明细 ID' });

  const bill = dailyBill.getBillByDate(date);
  if (!bill) return res.status(404).json({ error: '账单不存在' });

  const item = validateBillItemBelongsToBill(bill.id, Number(itemId));
  if (!item) return res.status(404).json({ error: '明细不存在' });

  const { getDB } = require('../models/db');
  const db = getDB();
  try {
    db.transaction(() => {
      billItem.updateItem(item.id, req.body);
      dailyBill.updateBillTotals(bill.id);
    })();
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  res.json(billItem.getItemById(item.id));
});

// 切换隐藏/显示（校验归属）
router.put('/:date/items/:itemId/toggle-visibility', (req, res) => {
  const { date } = req.params;
  const itemId = req.params.itemId;
  if (!isValidDate(date)) return res.status(400).json({ error: '无效的日期格式' });
  if (!isPositiveInt(itemId)) return res.status(400).json({ error: '无效的明细 ID' });

  const bill = dailyBill.getBillByDate(date);
  if (!bill) return res.status(404).json({ error: '账单不存在' });

  const item = validateBillItemBelongsToBill(bill.id, Number(itemId));
  if (!item) return res.status(404).json({ error: '明细不存在' });

  const { visible } = req.body;
  const { getDB } = require('../models/db');
  const db = getDB();
  const result = db.transaction(() => {
    const r = billItem.toggleVisibility(item.id, visible);
    if (r.error) return r;
    dailyBill.updateBillTotals(bill.id);
    return r;
  })();
  if (result.error) return res.status(400).json({ error: result.error });
  res.json(result);
});

// 批次管理

function validateBillItemBelongsToBill(billId, itemId) {
  const db = require('../models/db').getDB();
  return db.prepare('SELECT * FROM bill_items WHERE id = ? AND bill_id = ?').get(itemId, billId);
}

function validatePurchaseItem(item) {
  if (!item) return '明细不存在';
  if (item.item_type !== 'purchase_expense') return '只有收货支出明细支持批次管理';
  return null;
}

// 批次写操作统一封装：明细重算 + 账单总计 与批次写在同一事务内
function runBatchMutation(billId, itemId, fn) {
  const { getDB } = require('../models/db');
  const db = getDB();
  return db.transaction(() => {
    const result = fn();
    batchEntry.recomputeItemTotals(itemId);
    dailyBill.updateBillTotals(billId);
    return result;
  })();
}

// 列出某小分类的所有批次
router.get('/:date/items/:itemId/batches', (req, res) => {
  const { date } = req.params;
  const itemId = req.params.itemId;
  if (!isValidDate(date)) return res.status(400).json({ error: '无效的日期格式' });
  if (!isPositiveInt(itemId)) return res.status(400).json({ error: '无效的明细 ID' });

  const bill = dailyBill.getBillByDate(date);
  if (!bill) return res.status(404).json({ error: '账单不存在' });

  const item = validateBillItemBelongsToBill(bill.id, Number(itemId));
  const itemError = validatePurchaseItem(item);
  if (itemError) return res.status(item ? 400 : 404).json({ error: itemError });

  const batches = batchEntry.getBatchesByItemId(item.id);
  res.json({ batches, item, bill });
});

// 新增批次
router.post('/:date/items/:itemId/batches', (req, res) => {
  const { date } = req.params;
  const itemId = req.params.itemId;
  if (!isValidDate(date)) return res.status(400).json({ error: '无效的日期格式' });
  if (!isPositiveInt(itemId)) return res.status(400).json({ error: '无效的明细 ID' });

  const bill = dailyBill.getBillByDate(date);
  if (!bill) return res.status(404).json({ error: '账单不存在' });

  const item = validateBillItemBelongsToBill(bill.id, Number(itemId));
  const itemError = validatePurchaseItem(item);
  if (itemError) return res.status(item ? 400 : 404).json({ error: itemError });

  const { name, weight, amount } = req.body;
  if (!name) return res.status(400).json({ error: '批次名称不能为空' });

  const w = Number(weight);
  const a = Number(amount);
  if (!Number.isFinite(w) || !Number.isFinite(a)) return res.status(400).json({ error: '重量和金额必须是有效数字' });
  if (w < 0 || a < 0) return res.status(400).json({ error: '重量和金额不能为负数' });
  if (w === 0 && a === 0) return res.status(400).json({ error: '重量和金额不能同时为 0' });

  const batch = runBatchMutation(bill.id, item.id, () =>
    batchEntry.createBatchEntry(item.id, { name, weight: w, amount: a })
  );

  const updatedItem = billItem.getItemById(item.id);
  const updatedBill = dailyBill.getBillByDate(date);
  res.json({ batch, item: updatedItem, bill: updatedBill });
});

// 修改批次
router.put('/:date/items/:itemId/batches/:batchId', (req, res) => {
  const { date } = req.params;
  const itemId = req.params.itemId;
  const batchId = req.params.batchId;
  if (!isValidDate(date)) return res.status(400).json({ error: '无效的日期格式' });
  if (!isPositiveInt(itemId) || !isPositiveInt(batchId)) return res.status(400).json({ error: '无效的 ID' });

  const bill = dailyBill.getBillByDate(date);
  if (!bill) return res.status(404).json({ error: '账单不存在' });

  const item = validateBillItemBelongsToBill(bill.id, Number(itemId));
  const itemError = validatePurchaseItem(item);
  if (itemError) return res.status(item ? 400 : 404).json({ error: itemError });

  const bid = Number(batchId);
  const existing = batchEntry.getBatchById(bid);
  if (!existing || existing.bill_item_id !== item.id) {
    return res.status(404).json({ error: '批次不存在' });
  }

  const { name, weight, amount } = req.body;

  const w = weight !== undefined ? Number(weight) : undefined;
  const a = amount !== undefined ? Number(amount) : undefined;
  if (w !== undefined && !Number.isFinite(w)) return res.status(400).json({ error: '重量必须是有效数字' });
  if (a !== undefined && !Number.isFinite(a)) return res.status(400).json({ error: '金额必须是有效数字' });
  if (w !== undefined && w < 0) return res.status(400).json({ error: '重量不能为负数' });
  if (a !== undefined && a < 0) return res.status(400).json({ error: '金额不能为负数' });
  if (w !== undefined || a !== undefined) {
    const finalWeight = w !== undefined ? w : existing.weight;
    const finalAmount = a !== undefined ? a : existing.amount;
    if (finalWeight === 0 && finalAmount === 0) {
      return res.status(400).json({ error: '重量和金额不能同时为 0' });
    }
  }

  const updated = runBatchMutation(bill.id, item.id, () =>
    batchEntry.updateBatchEntry(bid, {
      name: name !== undefined ? name : undefined,
      weight: w,
      amount: a
    })
  );

  const updatedItem = billItem.getItemById(item.id);
  const updatedBill = dailyBill.getBillByDate(date);
  res.json({ batch: updated, item: updatedItem, bill: updatedBill });
});

// 删除批次
router.delete('/:date/items/:itemId/batches/:batchId', (req, res) => {
  const { date } = req.params;
  const itemId = req.params.itemId;
  const batchId = req.params.batchId;
  if (!isValidDate(date)) return res.status(400).json({ error: '无效的日期格式' });
  if (!isPositiveInt(itemId) || !isPositiveInt(batchId)) return res.status(400).json({ error: '无效的 ID' });

  const bill = dailyBill.getBillByDate(date);
  if (!bill) return res.status(404).json({ error: '账单不存在' });

  const item = validateBillItemBelongsToBill(bill.id, Number(itemId));
  const itemError = validatePurchaseItem(item);
  if (itemError) return res.status(item ? 400 : 404).json({ error: itemError });

  const bid = Number(batchId);
  const existing = batchEntry.getBatchById(bid);
  if (!existing || existing.bill_item_id !== item.id) {
    return res.status(404).json({ error: '批次不存在' });
  }

  runBatchMutation(bill.id, item.id, () => batchEntry.deleteBatchEntry(bid));

  const updatedItem = billItem.getItemById(item.id);
  const updatedBill = dailyBill.getBillByDate(date);
  res.json({ item: updatedItem, bill: updatedBill });
});

module.exports = router;
