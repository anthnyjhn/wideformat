'use strict';

/** Parse a user-entered number. Returns NaN when blank or invalid. */
function num(v) {
  if (v === undefined || v === null) return NaN;
  const s = String(v).trim().replace(/,/g, '');
  if (s === '') return NaN;
  return Number(s);
}

function str(v, max = 200) {
  return String(v ?? '').trim().slice(0, max);
}

function fmt(n, dp = 2) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return '';
  return Number(n).toLocaleString('en-AU', { maximumFractionDigits: dp });
}

/** Format an SQLite UTC datetime for display in the site's time zone. */
function fmtDate(sqlDate, withTime = true) {
  if (!sqlDate) return '';
  const d = new Date(sqlDate.replace(' ', 'T') + 'Z');
  const opts = { timeZone: process.env.TZ_DISPLAY || 'Australia/Sydney', day: '2-digit', month: 'short', year: 'numeric' };
  if (withTime) Object.assign(opts, { hour: '2-digit', minute: '2-digit', hour12: false });
  return d.toLocaleString('en-AU', opts);
}

/** RFC 4180 CSV. */
function toCsv(headers, rows) {
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [headers, ...rows].map((r) => r.map(esc).join(',')).join('\r\n') + '\r\n';
}

function baseUrl(settings) {
  return String(settings.base_url || '').replace(/\/+$/, '');
}

module.exports = { num, str, fmt, fmtDate, toCsv, baseUrl };
