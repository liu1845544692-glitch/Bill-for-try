const express = require('express');
const path = require('path');

const { localDateString } = require('./utils/date');

const app = express();

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.disable('view cache');

// API routes
app.use('/api/categories', require('./routes/categories'));
app.use('/api/bills', require('./routes/bills'));
app.use('/api/summary', require('./routes/summary'));
app.use('/api/data', require('./routes/data'));

// Page routes
app.get('/', (req, res) => res.redirect('/today'));

app.get('/today', (req, res) => {
  res.render('today', { activePage: 'today', date: localDateString() });
});

app.get('/history', (req, res) => {
  res.render('history', { activePage: 'history' });
});

app.get('/summary', (req, res) => {
  res.render('summary', { activePage: 'summary' });
});

app.get('/categories', (req, res) => {
  res.render('categories', { activePage: 'categories' });
});

app.get('/data', (req, res) => {
  res.render('data', { activePage: 'data' });
});

module.exports = app;
