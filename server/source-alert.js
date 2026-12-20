'use strict';

// updateAlert 事件校验。
// 对齐洛雪官方行为：log 必传且为字符串，空串丢弃；超过 1024 字符整条丢弃（不是截断）；
// updateUrl 选传，必须是 http(s) 且不超过 1024 字符；每次脚本运行只生效一次。

const crypto = require('crypto');

const MAX_LOG = 1024;
const MAX_URL = 1024;

function normalizeUpdateAlert(data, alreadySet) {
  if (alreadySet) return null;
  if (!data || typeof data !== 'object') return null;

  const log = typeof data.log === 'string' ? data.log : '';
  if (!log.trim()) return null;
  if (log.length > MAX_LOG) return null;

  let updateUrl = '';
  if (typeof data.updateUrl === 'string' && data.updateUrl) {
    if (data.updateUrl.length > MAX_URL) return null;
    if (!/^https?:\/\//i.test(data.updateUrl)) return null;
    updateUrl = data.updateUrl;
  }
  return { log, updateUrl, receivedAt: Date.now() };
}

function alertKey(alert) {
  if (!alert || typeof alert.log !== 'string') return '';
  return crypto.createHash('md5').update(alert.log).digest('hex').slice(0, 16);
}

module.exports = { normalizeUpdateAlert, alertKey, MAX_LOG, MAX_URL };
