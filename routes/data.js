const express = require('express');
const router = express.Router();
const { getSummaryData } = require('../utils/summaryQuery');
const { buildSummaryWorkbook, computeRangeLabel, datePart } = require('../utils/excelExport');

// Excel 汇总导出：按区间或指定日期导出汇总统计
router.get('/export-summary', async (req, res) => {
  try {
    const { mode = 'range', start, end, dates } = req.query;
    const opts = mode === 'dates'
      ? { dates: [].concat(dates || []).filter(Boolean) }
      : { start, end };

    const data = getSummaryData(opts);
    const rangeLabel = computeRangeLabel(opts);
    const wb = buildSummaryWorkbook(data, { rangeLabel });

    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    const filename = `汇总统计-${datePart(opts)}.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition',
      `attachment; filename="summary-${datePart(opts)}.xlsx"; filename*=UTF-8''${encodeURIComponent(filename)}`);
    res.send(buffer);
  } catch (e) {
    if (!res.headersSent) return res.status(400).json({ error: e.message });
    res.end();
  }
});

module.exports = router;
