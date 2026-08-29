const { getDB } = require('./db');
const { recomputeItemTotals } = require('./batchEntry');

function getItemById(id) {
  const db = getDB();
  return db.prepare(`
    SELECT bi.*, s.name as subcategory_name, c.category_type as cat_type
    FROM bill_items bi
    JOIN subcategories s ON s.id = bi.subcategory_id
    JOIN categories c ON c.id = bi.category_id
    WHERE bi.id = ?
  `).get(id);
}

function updateItem(id, fields) {
  const db = getDB();
  const now = new Date().toISOString();
  const item = getItemById(id);
  if (!item) return null;

  const toFinite = (v, fallback) => {
    if (v === undefined || v === null) return fallback;
    const n = Number(v);
    if (!Number.isFinite(n)) throw new Error('数值字段必须是有效数字');
    return n;
  };

  const weight = toFinite(fields.weight, item.weight);
  const unit_price = fields.unit_price === undefined || fields.unit_price === null
    ? item.unit_price
    : toFinite(fields.unit_price, item.unit_price);
  const amount = toFinite(fields.amount, item.amount);
  const amount_manual = toFinite(fields.amount_manual, item.amount_manual);
  const note = fields.note !== undefined ? fields.note : item.note;

  db.prepare(`UPDATE bill_items SET weight=?, unit_price=?, amount=?, amount_manual=?, note=?, updated_at=?
    WHERE id=?`).run(weight, unit_price, amount, amount_manual, note, now, id);

  // 收货支出的重量/金额以批次合计为准：若该明细存在批次记录，忽略手改数值，以批次重算
  // （调用方保证在事务内）
  if (item.cat_type === 'purchase_expense') {
    const batchCnt = db.prepare('SELECT COUNT(*) as cnt FROM batch_entries WHERE bill_item_id = ?').get(id).cnt;
    if (batchCnt > 0) recomputeItemTotals(id);
  }

  return getItemById(id);
}

function toggleVisibility(id, visible) {
  const db = getDB();
  const now = new Date().toISOString();
  const item = getItemById(id);
  if (!item) return { error: '明细不存在' };

  // 隐藏时校验
  if (!visible) {
    if (item.cat_type === 'purchase_expense') {
      if (item.weight !== 0 || item.amount !== 0) {
        return { error: '该分类已有数据，请先清空重量和金额后再隐藏' };
      }
      // 存在批次记录也视为有数据：重量/金额可能被清空，但批次记录仍参与合计
      const batchCnt = db.prepare('SELECT COUNT(*) as cnt FROM batch_entries WHERE bill_item_id = ?').get(id).cnt;
      if (batchCnt > 0) {
        return { error: '该分类存在批次记录，请先删除批次后再隐藏' };
      }
    } else {
      if (item.amount !== 0) {
        return { error: '该分类已有数据，请先清空金额后再隐藏' };
      }
    }
  }

  db.prepare('UPDATE bill_items SET is_visible = ?, updated_at = ? WHERE id = ?')
    .run(visible ? 1 : 0, now, id);
  return getItemById(id);
}

// 批量保存账单明细。
// 对存在 batch_entries 的收货明细，批次合计是服务端唯一可信来源：
// 客户端提交的重量/金额一律忽略（只保存备注等文本字段），随后在同一事务内
// 重算批次合计，并更新账单总计。
// @returns 受影响且需要重算账单总计的 bill_id 数组
function saveAllItems(bill_id, items) {
  const db = getDB();
  const now = new Date().toISOString();

  const save = db.transaction((items) => {
    // Preserve existing values for fields not in the payload
    const existingStmt = db.prepare('SELECT * FROM bill_items WHERE id = ? AND bill_id = ?');
    const updateStmt = db.prepare(`UPDATE bill_items SET
      weight=?, unit_price=?, amount=?, amount_manual=?, note=?, updated_at=?
      WHERE id=? AND bill_id=?`);
    const recomputeStmt = db.prepare(`
      UPDATE bill_items SET
        weight = (SELECT COALESCE(SUM(weight), 0) FROM batch_entries WHERE bill_item_id = bill_items.id),
        amount = (SELECT COALESCE(SUM(amount), 0) FROM batch_entries WHERE bill_item_id = bill_items.id),
        updated_at = ?
      WHERE id = ?
    `);

    const affectedBillIds = new Set([bill_id]);
    const itemIdsToRecompute = [];

    for (const item of items) {
      const existing = existingStmt.get(item.id, bill_id);
      if (!existing) continue;

      const hasBatches = db.prepare(
        'SELECT COUNT(*) as cnt FROM batch_entries WHERE bill_item_id = ?'
      ).get(item.id).cnt > 0;

      // 收货明细：存在批次时，批次合计为准，忽略客户端重量/金额
      const useBatchTotal = existing.item_type === 'purchase_expense' && hasBatches;
      const weight = useBatchTotal ? existing.weight : (item.weight ?? existing.weight);
      const amount = useBatchTotal ? existing.amount : (item.amount ?? existing.amount);

      updateStmt.run(
        weight,
        item.unit_price !== undefined ? item.unit_price : existing.unit_price,
        amount,
        item.amount_manual ?? existing.amount_manual,
        item.note !== undefined ? item.note : existing.note,
        now,
        item.id,
        bill_id
      );

      if (useBatchTotal) itemIdsToRecompute.push(item.id);
    }

    // 对存在批次的明细，以批次合计重算（同一事务）
    for (const id of itemIdsToRecompute) {
      recomputeStmt.run(now, id);
    }

    return Array.from(affectedBillIds);
  });

  return save(items);
}

module.exports = { getItemById, updateItem, toggleVisibility, saveAllItems };
