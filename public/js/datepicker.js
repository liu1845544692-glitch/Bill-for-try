// 自定义日期选择器：替代浏览器原生 date picker 弹层
// 保持 input[type="date"] 元素本身不变：
//   - value 格式仍为 YYYY-MM-DD
//   - 选中后派发 change 事件（触发原有 onchange / 查询逻辑）
//   - id / name / 事件监听 均不改变
(function () {
  'use strict';

  var WEEK = ['日', '一', '二', '三', '四', '五', '六'];
  var MONTHS = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];
  var pad = function (n) { return String(n).padStart(2, '0'); };
  var toISO = function (y, m, d) { return y + '-' + pad(m + 1) + '-' + pad(d); };
  var parseISO = function (s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
    if (!m) return null;
    return { y: +m[1], m: +m[2] - 1, d: +m[3] };
  };

  var panel = null;
  var curInput = null;
  var vy = 0; // view year
  var vm = 0; // view month index

  function ensurePanel() {
    if (panel) return panel;
    panel = document.createElement('div');
    panel.className = 'dp-panel';
    panel.setAttribute('role', 'dialog');
    panel.style.display = 'none';
    document.body.appendChild(panel);
    return panel;
  }

  function today() {
    var n = new Date();
    return { y: n.getFullYear(), m: n.getMonth(), d: n.getDate() };
  }

  function buildGrid() {
    var first = new Date(vy, vm, 1);
    var startDow = first.getDay();
    var dim = new Date(vy, vm + 1, 0).getDate();
    var prevDim = new Date(vy, vm, 0).getDate();
    var cells = [];
    var i, d, nextD;
    for (i = startDow - 1; i >= 0; i--) cells.push({ y: vy, m: vm - 1, d: prevDim - i, other: true });
    for (d = 1; d <= dim; d++) cells.push({ y: vy, m: vm, d: d, other: false });
    nextD = 1;
    while (cells.length % 7 !== 0) cells.push({ y: vy, m: vm + 1, d: nextD++, other: true });
    return cells;
  }

  function cellKey(c) { return toISO(c.y, c.m, c.d); }

  function render() {
    var t = today();
    var cur = curInput ? parseISO(curInput.value) : null;
    var todayKey = toISO(t.y, t.m, t.d);
    var curKey = cur ? toISO(cur.y, cur.m, cur.d) : null;

    var html = '';
    html += '<div class="dp-header">';
    html += '<span class="dp-title">';
    html += '<select class="dp-year" data-action="year" aria-label="选择年份">';
    for (var y = vy - 8; y <= vy + 8; y++) {
      html += '<option value="' + y + '"' + (y === vy ? ' selected' : '') + '>' + y + '年</option>';
    }
    html += '</select>';
    html += '<select class="dp-month" data-action="month" aria-label="选择月份">';
    for (var mi = 0; mi < 12; mi++) {
      html += '<option value="' + mi + '"' + (mi === vm ? ' selected' : '') + '>' + MONTHS[mi] + '</option>';
    }
    html += '</select>';
    html += '</span>';
    html += '</div>';
    html += '<div class="dp-weekdays">' + WEEK.map(function (w) { return '<span>' + w + '</span>'; }).join('') + '</div>';
    html += '<div class="dp-grid">';
    buildGrid().forEach(function (c) {
      var key = cellKey(c);
      var cls = 'dp-cell';
      if (c.other) cls += ' other';
      if (key === todayKey) cls += ' today';
      if (curKey && key === curKey) cls += ' selected';
      html += '<button type="button" class="' + cls + '" data-date="' + key + '">' + c.d + '</button>';
    });
    html += '</div>';
    panel.innerHTML = html;
  }

  function open(input) {
    var v = parseISO(input.value) || today();
    vy = v.y; vm = v.m;
    curInput = input;
    render();
    panel.style.display = 'block';
    var r = input.getBoundingClientRect();
    var pWidth = 268;
    var left = r.left + window.scrollX;
    if (left + pWidth > window.innerWidth - 8) left = Math.max(8, window.innerWidth - pWidth - 8);
    panel.style.left = left + 'px';
    panel.style.top = (r.bottom + 6 + window.scrollY) + 'px';
  }

  function close() {
    if (panel) panel.style.display = 'none';
    curInput = null;
  }

  // 同步显示层：无值显示“选择日期”，有值显示实际日期
  function syncDisplay(el) {
    if (!el.__dpDisplay) return;
    if (el.value) {
      el.__dpDisplay.textContent = el.value;
      el.__dpWrap.classList.add('has-value');
    } else {
      el.__dpDisplay.textContent = '选择日期';
      el.__dpWrap.classList.remove('has-value');
    }
  }

  function init() {
    var inputs = document.querySelectorAll('input[type="date"]');
    Array.prototype.forEach.call(inputs, function (el) {
      if (el.getAttribute('data-dp-enhanced')) return;
      el.setAttribute('data-dp-enhanced', '1');

      // 外层包裹：透明 input 承载值/点击/change，显示层承载“选择日期”或真实日期
      var wrap = document.createElement('span');
      wrap.className = 'dp-wrap';
      var display = document.createElement('span');
      display.className = 'dp-display';
      el.parentNode.insertBefore(wrap, el);
      wrap.appendChild(display);
      wrap.appendChild(el);
      el.__dpWrap = wrap;
      el.__dpDisplay = display;

      // readonly 阻止原生弹层打开；值仍可程序化设置
      el.readOnly = true;
      el.classList.add('dp-enhanced');
      syncDisplay(el);
      el.addEventListener('change', function () { syncDisplay(el); });
      el.addEventListener('click', function (e) {
        e.preventDefault();
        if (panel && panel.style.display === 'block' && curInput === el) { close(); return; }
        open(el);
      });
    });

    ensurePanel().addEventListener('click', function (e) {
      var day = e.target.closest('.dp-cell');
      if (day && curInput) {
        curInput.value = day.getAttribute('data-date');
        // 派发 change 事件，触发原有 onchange / 查询逻辑
        curInput.dispatchEvent(new Event('change', { bubbles: true }));
        close();
      }
    });

    // 年月下拉选择
    ensurePanel().addEventListener('change', function (e) {
      var sel = e.target.closest('select[data-action]');
      if (!sel) return;
      var action = sel.getAttribute('data-action');
      if (action === 'year') {
        vy = +sel.value;
      } else if (action === 'month') {
        vm = +sel.value;
      }
      render();
    });

    document.addEventListener('click', function (e) {
      if (!panel || panel.style.display !== 'block') return;
      if (panel.contains(e.target)) return;
      if (e.target.closest('input[type="date"]')) return;
      close();
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && panel && panel.style.display === 'block') close();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
