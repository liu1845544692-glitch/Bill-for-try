const { getDB } = require('./db');
const { generateUUID } = require('../utils/uuid');

function getSubcategoryById(id) {
  const db = getDB();
  return db.prepare('SELECT s.*, c.category_type FROM subcategories s JOIN categories c ON c.id = s.category_id WHERE s.id = ?').get(id);
}

function createSubcategory({ category_id, name }) {
  const db = getDB();
  const now = new Date().toISOString();
  const uuid = generateUUID();

  const create = db.transaction(() => {
    const category = db.prepare('SELECT * FROM categories WHERE id = ?').get(category_id);
    if (!category) throw new Error('大分类不存在');

    // 同一大分类下不允许重名的小分类（不同大分类之间允许同名）
    const dup = db.prepare('SELECT * FROM subcategories WHERE category_id = ? AND name = ?').get(category_id, name);
    if (dup) throw new Error(`小分类「${name}」在该大分类下已存在，不能重复添加`);

    db.prepare(`INSERT INTO subcategories (uuid, category_id, name, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)`).run(uuid, category_id, name, now, now);

    const sub = db.prepare('SELECT * FROM subcategories WHERE uuid = ?').get(uuid);

    const bills = db.prepare('SELECT * FROM daily_bills').all();
    const insertItem = db.prepare(`INSERT OR IGNORE INTO bill_items
      (uuid, bill_id, category_id, subcategory_id, item_type, weight, unit_price, amount, amount_manual, is_visible, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 0, NULL, 0, 0, 1, ?, ?)`);

    for (const bill of bills) {
      insertItem.run(generateUUID(), bill.id, category_id, sub.id, category.category_type, now, now);
    }

    return sub;
  });

  return create();
}

function updateSubcategory(id, { name, is_active, sort_order }) {
  const db = getDB();
  const now = new Date().toISOString();
  const existing = db.prepare('SELECT * FROM subcategories WHERE id = ?').get(id);
  if (!existing) return null;
  const activeChanged = is_active !== undefined && is_active !== null;
  const newIsActive = normalizeActiveFlag(is_active, existing.is_active);

  db.transaction(() => {
    db.prepare('UPDATE subcategories SET name = ?, is_active = ?, sort_order = ?, updated_at = ? WHERE id = ?')
      .run(name ?? existing.name, newIsActive, sort_order ?? existing.sort_order, now, id);

    // 停用时：仅隐藏真正空的行（无重量/金额/备注/批次），有内容的行保留
    if (activeChanged && newIsActive === 0) {
      db.prepare(`
        UPDATE bill_items SET is_visible = 0, updated_at = ?
        WHERE subcategory_id = ? AND weight = 0 AND amount = 0
          AND TRIM(COALESCE(note, '')) = ''
          AND NOT EXISTS (SELECT 1 FROM batch_entries be WHERE be.bill_item_id = bill_items.id)
      `).run(now, id);
    }

    // 启用时：先恢复停用时被系统隐藏的空行（只恢复真正为空的行），再补建缺失的 bill_items
    if (activeChanged && newIsActive === 1) {
      db.prepare(`
        UPDATE bill_items SET is_visible = 1, updated_at = ?
        WHERE subcategory_id = ? AND weight = 0 AND amount = 0
          AND TRIM(COALESCE(note, '')) = ''
          AND NOT EXISTS (SELECT 1 FROM batch_entries be WHERE be.bill_item_id = bill_items.id)
      `).run(now, id);
      const sub = db.prepare('SELECT s.*, c.category_type FROM subcategories s JOIN categories c ON c.id = s.category_id WHERE s.id = ?').get(id);
      const bills = db.prepare('SELECT * FROM daily_bills').all();
      const insertItem = db.prepare(`INSERT OR IGNORE INTO bill_items
        (uuid, bill_id, category_id, subcategory_id, item_type, weight, unit_price, amount, amount_manual, is_visible, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 0, NULL, 0, 0, 1, ?, ?)`);
      for (const bill of bills) {
        insertItem.run(generateUUID(), bill.id, sub.category_id, id, sub.category_type, now, now);
      }
    }
  })();

  return db.prepare('SELECT * FROM subcategories WHERE id = ?').get(id);
}

function normalizeActiveFlag(value, fallback) {
  if (value === undefined || value === null) return Number(fallback);
  const normalized = Number(value);
  if (normalized !== 0 && normalized !== 1) throw new Error('is_active 必须是 0 或 1');
  return normalized;
}

// 永久删除小分类：服务端复查是否真的无数据（重量/金额/备注/批次）。
// 有数据则拒绝删除（返回 null，由调用方决定停用），避免只信前端状态导致丢数据。
function deleteSubcategory(id) {
  const db = getDB();
  const sub = db.prepare('SELECT * FROM subcategories WHERE id = ?').get(id);
  if (!sub) return { error: '小分类不存在', code: 'NOT_FOUND' };

  const hasData = hasNonZeroData(id);
  if (hasData) return { error: '该小分类存在数据（重量/金额/备注/批次），不能删除', code: 'HAS_DATA' };

  db.transaction(() => {
    db.prepare(`
      DELETE FROM batch_entries
      WHERE bill_item_id IN (SELECT id FROM bill_items WHERE subcategory_id = ?)
    `).run(id);
    db.prepare('DELETE FROM bill_items WHERE subcategory_id = ?').run(id);
    db.prepare('DELETE FROM subcategories WHERE id = ?').run(id);
  })();
  return { success: true };
}

// 有数据 = 重量/金额非零、备注非空、或存在批次记录
function hasNonZeroData(id) {
  const db = getDB();
  const row = db.prepare(`
    SELECT COUNT(*) as cnt FROM bill_items bi
    WHERE bi.subcategory_id = ? AND (
      bi.weight != 0 OR bi.amount != 0
      OR TRIM(COALESCE(bi.note, '')) != ''
      OR EXISTS (SELECT 1 FROM batch_entries be WHERE be.bill_item_id = bi.id)
    )
  `).get(id);
  return row.cnt > 0;
}

function reorderSubcategories(ids) {
  const db = getDB();
  const now = new Date().toISOString();
  db.transaction(() => {
    const stmt = db.prepare('UPDATE subcategories SET sort_order = ?, updated_at = ? WHERE id = ?');
    ids.forEach((id, idx) => stmt.run(idx, now, id));
  })();
  return true;
}

module.exports = { getSubcategoryById, createSubcategory, updateSubcategory, deleteSubcategory, hasNonZeroData, reorderSubcategories };
