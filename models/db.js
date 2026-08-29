const Database = require('better-sqlite3');
const path = require('path');
const { generateUUID } = require('../utils/uuid');

// 默认路径为 data/account.db，测试时可通过 BILL_DB_PATH 覆盖
const DB_PATH = process.env.BILL_DB_PATH || path.join(__dirname, '..', 'data', 'account.db');
let db;

function getDB() {
  if (!db) {
    db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    initTables();
    seedData();
  }
  return db;
}

function initTables() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uuid TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      category_type TEXT NOT NULL CHECK(category_type IN ('purchase_expense','operation_expense','sales_income')),
      sort_order INTEGER DEFAULT 0,
      is_active INTEGER DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS subcategories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uuid TEXT NOT NULL UNIQUE,
      category_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      sort_order INTEGER DEFAULT 0,
      is_active INTEGER DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (category_id) REFERENCES categories(id)
    );

    CREATE TABLE IF NOT EXISTS daily_bills (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uuid TEXT NOT NULL UNIQUE,
      bill_date TEXT NOT NULL UNIQUE,
      purchase_total_weight REAL DEFAULT 0,
      purchase_total_amount REAL DEFAULT 0,
      operation_expense_total_amount REAL DEFAULT 0,
      sales_income_total_amount REAL DEFAULT 0,
      note TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bill_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uuid TEXT NOT NULL UNIQUE,
      bill_id INTEGER NOT NULL,
      category_id INTEGER NOT NULL,
      subcategory_id INTEGER NOT NULL,
      item_type TEXT NOT NULL CHECK(item_type IN ('purchase_expense','operation_expense','sales_income')),
      weight REAL DEFAULT 0,
      unit_price REAL,
      amount REAL DEFAULT 0,
      amount_manual INTEGER DEFAULT 0,
      note TEXT,
      is_visible INTEGER DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (bill_id) REFERENCES daily_bills(id),
      FOREIGN KEY (category_id) REFERENCES categories(id),
      FOREIGN KEY (subcategory_id) REFERENCES subcategories(id),
      UNIQUE(bill_id, subcategory_id)
    );

    CREATE TABLE IF NOT EXISTS batch_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uuid TEXT NOT NULL UNIQUE,
      bill_item_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      weight REAL DEFAULT 0,
      amount REAL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (bill_item_id) REFERENCES bill_items(id)
    );

    CREATE INDEX IF NOT EXISTS idx_batch_entries_bill_item_id ON batch_entries(bill_item_id);
  `);
}

function seedData() {
  const count = db.prepare('SELECT COUNT(*) as cnt FROM categories').get();
  if (count.cnt > 0) return;

  const now = new Date().toISOString();

  // 运营支出大分类（固定一个）
  const opCatUUID = generateUUID();
  db.prepare(`INSERT INTO categories (uuid, name, category_type, sort_order, created_at, updated_at)
    VALUES (?, '运营支出', 'operation_expense', 0, ?, ?)`).run(opCatUUID, now, now);
  const opCat = db.prepare('SELECT id FROM categories WHERE uuid = ?').get(opCatUUID);

  const opSubs = ['生活支出', '油费', '人工费', '维修费', '其他'];
  for (const name of opSubs) {
    db.prepare(`INSERT INTO subcategories (uuid, category_id, name, sort_order, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)`).run(generateUUID(), opCat.id, name, 0, now, now);
  }

  // 收货支出大分类
  const purchaseCategories = [
    {
      name: '金属',
      subs: ['铜', '铝', '不锈钢']
    },
    {
      name: '纸类',
      subs: ['纸箱', '报纸']
    },
    {
      name: '塑料',
      subs: ['塑料瓶', '泡沫']
    }
  ];

  for (const cat of purchaseCategories) {
    const catUUID = generateUUID();
    db.prepare(`INSERT INTO categories (uuid, name, category_type, sort_order, created_at, updated_at)
      VALUES (?, ?, 'purchase_expense', 0, ?, ?)`).run(catUUID, cat.name, now, now);
    const catRow = db.prepare('SELECT id FROM categories WHERE uuid = ?').get(catUUID);
    for (const subName of cat.subs) {
      db.prepare(`INSERT INTO subcategories (uuid, category_id, name, sort_order, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)`).run(generateUUID(), catRow.id, subName, 0, now, now);
    }
  }

  // 卖货收入大分类
  const salesCategories = [
    {
      name: '金属收入',
      subs: ['铜', '铝', '铁']
    },
    {
      name: '塑料收入',
      subs: ['瓶子', '泡沫']
    },
    {
      name: '其他收入',
      subs: ['其他']
    }
  ];

  for (const cat of salesCategories) {
    const catUUID = generateUUID();
    db.prepare(`INSERT INTO categories (uuid, name, category_type, sort_order, created_at, updated_at)
      VALUES (?, ?, 'sales_income', 0, ?, ?)`).run(catUUID, cat.name, now, now);
    const catRow = db.prepare('SELECT id FROM categories WHERE uuid = ?').get(catUUID);
    for (const subName of cat.subs) {
      db.prepare(`INSERT INTO subcategories (uuid, category_id, name, sort_order, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)`).run(generateUUID(), catRow.id, subName, 0, now, now);
    }
  }
}

module.exports = { getDB };
