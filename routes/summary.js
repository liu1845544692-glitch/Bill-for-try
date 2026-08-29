const express = require('express');
const router = express.Router();
const { getSummaryData } = require('../utils/summaryQuery');

router.get('/', (req, res) => {
  const { start, end } = req.query;
  try {
    res.json(getSummaryData({ start, end }));
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

module.exports = router;
