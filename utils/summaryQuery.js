const { getDB } = require('../models/db');
const { isValidDate } = require('./date');

// 构造日期过滤 SQL 片段 + 参数
// opts: { start, end }（区间）或 { dates: string[] }（指定日期列表）
// @returns { whereSql: string, params: any[] }
function buildDateFilter(opts) {
  if (opts.dates) {
    const dates = Array.isArray(opts.dates) ? opts.dates : [opts.dates];
    if (dates.length === 0) throw new Error('请选择至少一个日期');
    for (const d of dates) {
      if (!isValidDate(d)) throw new Error(`无效的日期: ${d}`);
    }
    const placeholders = dates.map(() => '?').join(', ');
    return { whereSql: `b.bill_date IN (${placeholders})`, params: dates };
  }
  if (!opts.start || !opts.end) throw new Error('开始日期和结束日期必填');
  if (!isValidDate(opts.start) || !isValidDate(opts.end)) throw new Error('无效的日期格式');
  if (opts.start > opts.end) throw new Error('开始日期不能晚于结束日期');
  return { whereSql: 'b.bill_date >= ? AND b.bill_date <= ?', params: [opts.start, opts.end] };
}

// 汇总查询：收货支出 / 运营支出 / 卖货收入 三类的分组汇总 + 四类总计
// 返回结构与 GET /api/summary 完全一致，字段/排序规则一致
function getSummaryData(opts) {
  const db = getDB();
  const { whereSql, params } = buildDateFilter(opts);

  const purchaseSummary = db.prepare(`
    SELECT c.name as category_name, s.name as subcategory_name,
      COALESCE(SUM(bi.weight), 0) as total_weight,
      COALESCE(SUM(bi.amount), 0) as total_amount
    FROM bill_items bi
    JOIN daily_bills b ON b.id = bi.bill_id
    JOIN subcategories s ON s.id = bi.subcategory_id
    JOIN categories c ON c.id = bi.category_id
    WHERE bi.item_type = 'purchase_expense'
      AND bi.is_visible = 1
      AND ${whereSql}
    GROUP BY c.id, s.id
    ORDER BY c.sort_order, c.id, s.sort_order, s.id
  `).all(...params);

  const operationSummary = db.prepare(`
    SELECT s.name as subcategory_name,
      COALESCE(SUM(bi.amount), 0) as total_amount
    FROM bill_items bi
    JOIN daily_bills b ON b.id = bi.bill_id
    JOIN subcategories s ON s.id = bi.subcategory_id
    WHERE bi.item_type = 'operation_expense'
      AND bi.is_visible = 1
      AND ${whereSql}
    GROUP BY s.id
    ORDER BY s.sort_order, s.id
  `).all(...params);

  const salesSummary = db.prepare(`
    SELECT c.name as category_name, s.name as subcategory_name,
      COALESCE(SUM(bi.amount), 0) as total_amount
    FROM bill_items bi
    JOIN daily_bills b ON b.id = bi.bill_id
    JOIN subcategories s ON s.id = bi.subcategory_id
    JOIN categories c ON c.id = bi.category_id
    WHERE bi.item_type = 'sales_income'
      AND bi.is_visible = 1
      AND ${whereSql}
    GROUP BY c.id, s.id
    ORDER BY c.sort_order, c.id, s.sort_order, s.id
  `).all(...params);

  const purchaseTotals = db.prepare(`
    SELECT COALESCE(SUM(bi.weight), 0) as total_weight,
      COALESCE(SUM(bi.amount), 0) as total_amount
    FROM bill_items bi
    JOIN daily_bills b ON b.id = bi.bill_id
    WHERE bi.item_type = 'purchase_expense'
      AND bi.is_visible = 1
      AND ${whereSql}
  `).get(...params);

  const opTotal = db.prepare(`
    SELECT COALESCE(SUM(bi.amount), 0) as total_amount
    FROM bill_items bi
    JOIN daily_bills b ON b.id = bi.bill_id
    WHERE bi.item_type = 'operation_expense'
      AND bi.is_visible = 1
      AND ${whereSql}
  `).get(...params);

  const salesTotal = db.prepare(`
    SELECT COALESCE(SUM(bi.amount), 0) as total_amount
    FROM bill_items bi
    JOIN daily_bills b ON b.id = bi.bill_id
    WHERE bi.item_type = 'sales_income'
      AND bi.is_visible = 1
      AND ${whereSql}
  `).get(...params);

  return {
    purchaseSummary,
    operationSummary,
    salesSummary,
    totals: {
      purchase_total_weight: purchaseTotals.total_weight,
      purchase_total_amount: purchaseTotals.total_amount,
      operation_expense_total_amount: opTotal.total_amount,
      sales_income_total_amount: salesTotal.total_amount
    }
  };
}

module.exports = { getSummaryData, buildDateFilter };
