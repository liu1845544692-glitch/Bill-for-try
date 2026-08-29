const { getDB } = require('./db');
const { generateUUID } = require('../utils/uuid');

// 明细是否算“有数据”：重量非零、金额非零、备注去除空白后非空、或存在批次记录
const HAS_DATA_CONDITION = `(
  bi.weight != 0 OR bi.amount != 0
  OR TRIM(COALESCE(bi.note, '')) != ''
  OR EXISTS (SELECT 1 FROM batch_entries be WHERE be.bill_item_id = bi.id)
)`;

function getAllCategories() {
  const db = getDB();
  const categories = db.prepare(`
    SELECT c.*,
      (SELECT COUNT(*) FROM bill_items bi
       JOIN subcategories s ON s.id = bi.subcategory_id
       WHERE s.category_id = c.id AND ${HAS_DATA_CONDITION}) as has_data
    FROM categories c ORDER BY c.category_type, c.sort_order, c.id
  `).all();

  const subcategories = db.prepare(`
    SELECT s.*, c.name as category_name, c.category_type,
      (SELECT COUNT(*) FROM bill_items bi
       WHERE bi.subcategory_id = s.id AND ${HAS_DATA_CONDITION}) as has_data
    FROM subcategories s
    JOIN categories c ON c.id = s.category_id
    ORDER BY c.category_type, c.sort_order, s.sort_order, s.id
  `).all();

  return {
    categories: categories.map(c => ({ ...c, has_data: !!c.has_data })),
    subcategories: subcategories.map(s => ({ ...s, has_data: !!s.has_data }))
  };
}

function getCategoryById(id) {
  const db = getDB();
  return db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
}

function createCategory({ name, category_type }) {
  const db = getDB();
  const now = new Date().toISOString();
  const uuid = generateUUID();
  // 同一类型下不允许重名的大分类
  const dup = db.prepare('SELECT * FROM categories WHERE name = ? AND category_type = ?').get(name, category_type);
  if (dup) throw new Error(`大分类「${name}」已存在，不能重复添加`);
  db.prepare(`INSERT INTO categories (uuid, name, category_type, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)`).run(uuid, name, category_type, now, now);
  return db.prepare('SELECT * FROM categories WHERE uuid = ?').get(uuid);
}

function updateCategory(id, { name, is_active, sort_order }) {
  const db = getDB();
  const now = new Date().toISOString();
  const existing = db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
  if (!existing) return null;
  db.prepare('UPDATE categories SET name = ?, is_active = ?, sort_order = ?, updated_at = ? WHERE id = ?')
    .run(name ?? existing.name, normalizeActiveFlag(is_active, existing.is_active), sort_order ?? existing.sort_order, now, id);
  return db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
}

function normalizeActiveFlag(value, fallback) {
  if (value === undefined || value === null) return Number(fallback);
  const normalized = Number(value);
  if (normalized !== 0 && normalized !== 1) throw new Error('is_active 必须是 0 或 1');
  return normalized;
}

// 停用时隐藏“真正的空行”：重量/金额为 0、无备注、无批次。有备注或批次的保留（is_visible 不动）
function hideEmptyRowsForCategory(db, now, categoryId) {
  db.prepare(`
    UPDATE bill_items SET is_visible = 0, updated_at = ?
    WHERE subcategory_id IN (SELECT id FROM subcategories WHERE category_id = ?)
      AND weight = 0 AND amount = 0
      AND TRIM(COALESCE(note, '')) = ''
      AND NOT EXISTS (SELECT 1 FROM batch_entries be WHERE be.bill_item_id = bill_items.id)
  `).run(now, categoryId);
}

// 恢复停用时被系统隐藏的空行（只恢复真正为空的行；手动隐藏或含备注/批次的行不动）
function restoreEmptyRowsForCategory(db, now, categoryId) {
  db.prepare(`
    UPDATE bill_items SET is_visible = 1, updated_at = ?
    WHERE subcategory_id IN (SELECT id FROM subcategories WHERE category_id = ?)
      AND weight = 0 AND amount = 0
      AND TRIM(COALESCE(note, '')) = ''
      AND NOT EXISTS (SELECT 1 FROM batch_entries be WHERE be.bill_item_id = bill_items.id)
  `).run(now, categoryId);
}

function deactivateCategoryWithSubs(id) {
  const db = getDB();
  const now = new Date().toISOString();
  db.transaction(() => {
    db.prepare('UPDATE categories SET is_active = 0, updated_at = ? WHERE id = ?').run(now, id);
    db.prepare('UPDATE subcategories SET is_active = 0, updated_at = ? WHERE category_id = ?').run(now, id);
    hideEmptyRowsForCategory(db, now, id);
  })();
  return db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
}

// 删除大分类：无数据（重量/金额/备注/批次均为空）时彻底级联删除；
// 有数据则返回 HAS_DATA，由调用方转停用，保护历史数据
function deleteCategory(id) {
  const db = getDB();
  const category = db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
  if (!category) return { error: '大分类不存在', code: 'NOT_FOUND' };

  // 该分类下是否有数据（通过子分类的 bill_items / batch_entries）
  const hasData = db.prepare(`
    SELECT COUNT(*) as cnt FROM bill_items bi
    JOIN subcategories s ON s.id = bi.subcategory_id
    WHERE s.category_id = ? AND (
      bi.weight != 0 OR bi.amount != 0
      OR TRIM(COALESCE(bi.note, '')) != ''
      OR EXISTS (SELECT 1 FROM batch_entries be WHERE be.bill_item_id = bi.id)
    )
  `).get(id).cnt > 0;

  if (hasData) return { error: '该大分类下有数据，不能删除，只能停用', code: 'HAS_DATA' };

  db.transaction(() => {
    const subIds = db.prepare('SELECT id FROM subcategories WHERE category_id = ?').all(id).map(r => r.id);
    for (const sid of subIds) {
      db.prepare(`
        DELETE FROM batch_entries
        WHERE bill_item_id IN (SELECT id FROM bill_items WHERE subcategory_id = ?)
      `).run(sid);
      db.prepare('DELETE FROM bill_items WHERE subcategory_id = ?').run(sid);
      db.prepare('DELETE FROM subcategories WHERE id = ?').run(sid);
    }
    db.prepare('DELETE FROM categories WHERE id = ?').run(id);
  })();
  return { success: true };
}

function activateCategoryWithSubs(id) {
  const db = getDB();
  const now = new Date().toISOString();
  db.transaction(() => {
    db.prepare('UPDATE categories SET is_active = 1, updated_at = ? WHERE id = ?').run(now, id);
    db.prepare('UPDATE subcategories SET is_active = 1, updated_at = ? WHERE category_id = ?').run(now, id);

    restoreEmptyRowsForCategory(db, now, id);

    // 为所有已有账单补建缺失的 bill_items（停用期间创建的账单会缺少这些行）
    const category = db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
    const subs = db.prepare('SELECT * FROM subcategories WHERE category_id = ? AND is_active = 1').all(id);
    const bills = db.prepare('SELECT * FROM daily_bills').all();
    const insertItem = db.prepare(`INSERT OR IGNORE INTO bill_items
      (uuid, bill_id, category_id, subcategory_id, item_type, weight, unit_price, amount, amount_manual, is_visible, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 0, NULL, 0, 0, 1, ?, ?)`);
    for (const bill of bills) {
      for (const sub of subs) {
        insertItem.run(generateUUID(), bill.id, id, sub.id, category.category_type, now, now);
      }
    }
  })();
  return db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
}

function reorderCategories(ids) {
  const db = getDB();
  const now = new Date().toISOString();
  db.transaction(() => {
    const stmt = db.prepare('UPDATE categories SET sort_order = ?, updated_at = ? WHERE id = ?');
    ids.forEach((id, idx) => stmt.run(idx, now, id));
  })();
  return true;
}

module.exports = { getAllCategories, getCategoryById, createCategory, updateCategory, deactivateCategoryWithSubs, activateCategoryWithSubs, deleteCategory, reorderCategories };
