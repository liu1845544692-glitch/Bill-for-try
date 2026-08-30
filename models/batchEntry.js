const { getDB } = require('./db');
const { generateUUID } = require('../utils/uuid');

// recomputeItemTotals 与账单总计更新在同一个事务中执行，保证一致性。
// 由路由层把「批次写操作 + 明细重算 + 账单总计」包进一个 db.transaction。

function getBatchesByItemId(billItemId) {
  const db = getDB();
  return db.prepare(`
    SELECT * FROM batch_entries WHERE bill_item_id = ? ORDER BY created_at ASC
  `).all(billItemId);
}

function getBatchById(id) {
  const db = getDB();
  return db.prepare('SELECT * FROM batch_entries WHERE id = ?').get(id);
}

// 返回受影响 bill_items 的 id（用于路由层在事务内重算 + 更新账单总计）
function createBatchEntry(billItemId, { name = '', weight, amount }) {
  const db = getDB();
  const now = new Date().toISOString();
  const uuid = generateUUID();

  db.prepare(`
    INSERT INTO batch_entries (uuid, bill_item_id, name, weight, amount, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(uuid, billItemId, name, weight, amount, now, now);

  const entry = db.prepare('SELECT * FROM batch_entries WHERE uuid = ?').get(uuid);
  return entry;
}

function updateBatchEntry(id, { name, weight, amount }) {
  const db = getDB();
  const now = new Date().toISOString();
  const existing = getBatchById(id);
  if (!existing) return null;

  db.prepare(`
    UPDATE batch_entries SET name=?, weight=?, amount=?, updated_at=? WHERE id=?
  `).run(name ?? existing.name, weight ?? existing.weight, amount ?? existing.amount, now, id);

  return getBatchById(id);
}

function deleteBatchEntry(id) {
  const db = getDB();
  const existing = getBatchById(id);
  if (!existing) return null;

  db.prepare('DELETE FROM batch_entries WHERE id = ?').run(id);
  return { deleted: true, billItemId: existing.bill_item_id };
}

// 以批次合计重算单个明细（必须已在事务内被调用）
function recomputeItemTotals(billItemId) {
  const db = getDB();
  const now = new Date().toISOString();

  const totals = db.prepare(`
    SELECT COALESCE(SUM(weight), 0) as total_weight, COALESCE(SUM(amount), 0) as total_amount
    FROM batch_entries WHERE bill_item_id = ?
  `).get(billItemId);

  db.prepare(`
    UPDATE bill_items SET weight=?, amount=?, updated_at=? WHERE id=?
  `).run(totals.total_weight, totals.total_amount, now, billItemId);
}

module.exports = { getBatchesByItemId, getBatchById, createBatchEntry, updateBatchEntry, deleteBatchEntry, recomputeItemTotals };
