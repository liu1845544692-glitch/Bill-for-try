const ExcelJS = require('exceljs');
const { localDateTimeString } = require('./date');

// 计算范围标签，用于 Excel 标题行
//  - 区间模式：显示头尾日期（如「2026-01-01 至 2026-01-31」）
//  - 指定日期模式：把选中的每个日期都列出来。
//    同一年只显示月-日（如「10-1、10-3」）；跨年则按年份分组、按时间顺序（如「2025:10-1、10-3；2026:10-1、10-3」）
function computeRangeLabel(opts) {
  if (opts.dates) {
    const dates = Array.isArray(opts.dates) ? opts.dates : [opts.dates];
    const sorted = [...dates].sort(); // YYYY-MM-DD 字典序即时间序

    // 按年份分组
    const byYear = {};
    sorted.forEach((d) => {
      const year = d.slice(0, 4);
      const md = d.slice(5); // "MM-DD"
      const [m, day] = md.split('-');
      const fmt = `${Number(m)}-${Number(day)}`; // 去前导零：10-1
      if (!byYear[year]) byYear[year] = [];
      byYear[year].push(fmt);
    });

    const years = Object.keys(byYear).sort();
    // 只有一个年份：开头带年份，后续日期不重复年份
    // 多个年份：每个年份分组，按时间顺序排列
    return years.map((y) => `${y}:${byYear[y].join('、')}`).join('；');
  }
  return `${opts.start} 至 ${opts.end}`;
}

// 文件名用的日期片段：去掉连字符，区间用最小~最大
function datePart(opts) {
  const strip = (d) => String(d).replace(/-/g, '');
  if (opts.dates) {
    const dates = (Array.isArray(opts.dates) ? opts.dates : [opts.dates]).map(strip).sort();
    const min = dates[0];
    const max = dates[dates.length - 1];
    return dates.length === 1 ? min : `${min}-${max}`;
  }
  return `${strip(opts.start)}-${strip(opts.end)}`;
}

function buildSummaryWorkbook(data, { rangeLabel }) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('汇总统计');

  ws.columns = [
    { width: 18 }, { width: 18 }, { width: 16 }, { width: 16 }
  ];
  const moneyFmt = '#,##0.00';

  const titleFont = { bold: true, size: 16 };
  const sectionFont = { bold: true };
  const headerFont = { bold: true };
  const headerFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDDEBF7' } };
  const sectionFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } };
  const totalFont = { bold: true };

  let row = 1;
  // 标题
  ws.mergeCells(`A${row}:D${row}`);
  ws.getCell(`A${row}`).value = '废品回收汇总统计';
  ws.getCell(`A${row}`).font = titleFont;
  row++;
  // 范围
  ws.mergeCells(`A${row}:D${row}`);
  ws.getCell(`A${row}`).value = `统计范围：${rangeLabel}`;
  row++;
  // 导出时间（本地时间）
  ws.mergeCells(`A${row}:D${row}`);
  ws.getCell(`A${row}`).value = `导出时间：${localDateTimeString()}`;
  row += 2;

  // 区块标题
  const writeSectionTitle = (title) => {
    ws.mergeCells(`A${row}:D${row}`);
    ws.getCell(`A${row}`).value = title;
    ws.getCell(`A${row}`).font = sectionFont;
    ws.getCell(`A${row}`).fill = sectionFill;
    row++;
  };
  // 表头行
  const writeHeader = (headers) => {
    headers.forEach((h, i) => {
      const cell = ws.getCell(row, i + 1);
      cell.value = h;
      cell.font = headerFont;
      cell.fill = headerFill;
    });
    row++;
  };
  const writeNum = (r, c, v) => {
    const cell = ws.getCell(r, c);
    cell.value = Number(v);
    cell.numFmt = moneyFmt;
    return cell;
  };

  // 一、收货支出汇总
  writeSectionTitle('一、收货支出汇总');
  writeHeader(['大分类', '小分类', '总重量(kg)', '总金额(元)']);
  data.purchaseSummary.forEach((r) => {
    ws.getCell(row, 1).value = r.category_name;
    ws.getCell(row, 2).value = r.subcategory_name;
    writeNum(row, 3, r.total_weight);
    writeNum(row, 4, r.total_amount);
    row++;
  });
  ws.getCell(row, 1).value = '收货支出合计';
  ws.getCell(row, 1).font = totalFont;
  writeNum(row, 3, data.totals.purchase_total_weight).font = totalFont;
  writeNum(row, 4, data.totals.purchase_total_amount).font = totalFont;
  row += 2;

  // 二、运营支出汇总
  writeSectionTitle('二、运营支出汇总');
  writeHeader(['小分类', '总金额(元)']);
  data.operationSummary.forEach((r) => {
    ws.getCell(row, 1).value = r.subcategory_name;
    writeNum(row, 2, r.total_amount);
    row++;
  });
  ws.getCell(row, 1).value = '运营支出合计';
  ws.getCell(row, 1).font = totalFont;
  writeNum(row, 2, data.totals.operation_expense_total_amount).font = totalFont;
  row += 2;

  // 三、卖货收入汇总
  writeSectionTitle('三、卖货收入汇总');
  writeHeader(['大分类', '小分类', '总金额(元)']);
  data.salesSummary.forEach((r) => {
    ws.getCell(row, 1).value = r.category_name;
    ws.getCell(row, 2).value = r.subcategory_name;
    writeNum(row, 3, r.total_amount);
    row++;
  });
  ws.getCell(row, 1).value = '卖货收入合计';
  ws.getCell(row, 1).font = totalFont;
  writeNum(row, 3, data.totals.sales_income_total_amount).font = totalFont;
  row += 2;

  // 四、汇总总计
  writeSectionTitle('四、汇总总计');
  const totalItems = [
    ['收货总重量(kg)', data.totals.purchase_total_weight],
    ['收货支出总额(元)', data.totals.purchase_total_amount],
    ['运营支出总额(元)', data.totals.operation_expense_total_amount],
    ['卖货收入总额(元)', data.totals.sales_income_total_amount]
  ];
  totalItems.forEach(([label, val]) => {
    ws.getCell(row, 1).value = label;
    writeNum(row, 2, val);
    row++;
  });

  return wb;
}

module.exports = { buildSummaryWorkbook, computeRangeLabel, datePart };
