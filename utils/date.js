// 日期工具：本地日期格式化 + 严格 YYYY-MM-DD 校验
const pad = (n) => String(n).padStart(2, '0');

// 服务器本地年月日（不依赖 UTC），例如 2026-08-29
function localDateString(d) {
  const date = d || new Date();
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// 本地日期时间字符串，用于导出时间等展示
function localDateTimeString(d) {
  const date = d || new Date();
  return `${localDateString(date)} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// 严格校验 YYYY-MM-DD：必须是真实存在的日期（如 2026-02-30 非法）
function isValidDate(str) {
  if (typeof str !== 'string' || !DATE_RE.test(str)) return false;
  const [y, m, day] = str.split('-').map(Number);
  if (y < 1000 || y > 9999 || m < 1 || m > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(y, m - 1, day));
  return d.getUTCFullYear() === y && d.getUTCMonth() === m - 1 && d.getUTCDate() === day;
}

// 正整数校验（用于 ID 参数）
function isPositiveInt(v) {
  if (typeof v === 'string' && v.trim() === '') return false;
  const n = Number(v);
  return Number.isInteger(n) && n > 0;
}

module.exports = { localDateString, localDateTimeString, isValidDate, isPositiveInt };
