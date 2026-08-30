const { getDB } = require('./db');
const { generateUUID } = require('../utils/uuid');

function getBillByDate(bill_date) {
  const db = getDB();
  return db.prepare('SELECT * FROM daily_bills WHERE bill_date = ?').get(bill_date);
}

function getOrCreateBill(bill_date) {
  const db = getDB();
  let bill = getBillByDate(bill_date);
  if (!bill) {
    bill = createBill(bill_date);
  }
  return bill;
}

function createBill(bill_date) {
  const db = getDB();
  const now = new Date().toISOString();
  const uuid = generateUUID();

  const create = db.transaction(() => {
    db.prepare(`INSERT INTO daily_bills (uuid, bill_date, created_at, updated_at)
      VALUES (?, ?, ?, ?)`).run(uuid, bill_date, now, now);

    const bill = db.prepare('SELECT * FROM daily_bills WHERE uuid = ?').get(uuid);

    const subs = db.prepare(`
      SELECT s.*, c.category_type FROM subcategories s
      JOIN categories c ON c.id = s.category_id
      WHERE s.is_active = 1 AND c.is_active = 1
    `).all();

    const insertItem = db.prepare(`INSERT INTO bill_items
      (uuid, bill_id, category_id, subcategory_id, item_type, weight, unit_price, amount, amount_manual, is_visible, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 0, NULL, 0, 0, 1, ?, ?)`);

    for (const sub of subs) {
      insertItem.run(generateUUID(), bill.id, sub.category_id, sub.id, sub.category_type, now, now);
    }

    return bill;
  });

  return create();
}

function updateBillTotals(bill_id) {
  const db = getDB();
  const now = new Date().toISOString();

  const purchase = db.prepare(`
    SELECT COALESCE(SUM(weight), 0) as total_weight, COALESCE(SUM(amount), 0) as total_amount
    FROM bill_items WHERE bill_id = ? AND item_type = 'purchase_expense' AND is_visible = 1
  `).get(bill_id);

  const opExpense = db.prepare(`
    SELECT COALESCE(SUM(amount), 0) as total_amount
    FROM bill_items WHERE bill_id = ? AND item_type = 'operation_expense' AND is_visible = 1
  `).get(bill_id);

  const salesIncome = db.prepare(`
    SELECT COALESCE(SUM(amount), 0) as total_amount
    FROM bill_items WHERE bill_id = ? AND item_type = 'sales_income' AND is_visible = 1
  `).get(bill_id);

  db.prepare(`UPDATE daily_bills SET
    purchase_total_weight = ?, purchase_total_amount = ?,
    operation_expense_total_amount = ?, sales_income_total_amount = ?,
    updated_at = ?
    WHERE id = ?`).run(
    purchase.total_weight, purchase.total_amount,
    opExpense.total_amount, salesIncome.total_amount,
    now, bill_id
  );
}

function getBillItemsWithCategories(bill_id) {
  const db = getDB();
  return db.prepare(`
    SELECT bi.*, s.name as subcategory_name, c.name as category_name, c.category_type as cat_type
    FROM bill_items bi
    JOIN subcategories s ON s.id = bi.subcategory_id
    JOIN categories c ON c.id = bi.category_id
    WHERE bi.bill_id = ?
    ORDER BY
      CASE bi.item_type
        WHEN 'purchase_expense' THEN 1
        WHEN 'operation_expense' THEN 2
        WHEN 'sales_income' THEN 3
      END,
      c.sort_order, c.id,
      s.sort_order, s.id
  `).all(bill_id);
}

// 所有「有数据」的账单日期列表：只返回存在实际明细数据的日期
// （重量/金额非零，或写了备注；批次记录已重算进明细的重量/金额，天然覆盖）
function getAllBills() {
  const db = getDB();
  return db.prepare(`
    SELECT b.* FROM daily_bills b
    WHERE EXISTS (
      SELECT 1 FROM bill_items bi
      WHERE bi.bill_id = b.id
        AND (bi.weight != 0 OR bi.amount != 0
             OR (bi.note IS NOT NULL AND TRIM(bi.note) != ''))
    )
    ORDER BY b.bill_date DESC
  `).all();
}

module.exports = { getBillByDate, getOrCreateBill, createBill, updateBillTotals, getBillItemsWithCategories, getAllBills };
