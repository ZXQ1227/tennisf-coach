'use strict'

var INTENT_LABELS = {
  rally: '稳定对拉',
  drill: '专项练球',
  match: '计分对抗',
  doubles_rot: '双打轮转'
}

var LEVEL_LABELS = {
  any: '水平不限',
  beginner: '新手 2.0-2.5',
  intermediate: '进阶 3.0-3.5',
  advanced: '竞技 4.0+'
}

function parseFee(val) {
  var n = parseFloat(val)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.min(99999, Math.round(n * 10) / 10)
}

function fmtMoney(n) {
  var v = Math.round((Number(n) || 0) * 10) / 10
  return Number.isInteger(v) ? String(v) : v.toFixed(1)
}

/**
 * Pure AA bill calculator & formatter for WeChat group sharing.
 */
function buildAaBill(input) {
  var opts = input || {}
  var courtFee = parseFee(opts.courtFee)
  var ballFee = parseFee(opts.ballFee)
  var totalFee = Math.round((courtFee + ballFee) * 10) / 10
  var headcount = Math.max(1, Math.min(20, parseInt(opts.headcount, 10) || 1))
  var perPerson = totalFee > 0 ? Math.round((totalFee / headcount) * 10) / 10 : 0
  var venue = String(opts.venue || '球场').trim() || '球场'
  var date = String(opts.date || '').trim()
  var players = Array.isArray(opts.players)
    ? opts.players.filter(function(p) { return p && typeof p === 'string' })
    : []

  var parts = []
  if (courtFee > 0) parts.push('场地 ¥' + fmtMoney(courtFee))
  if (ballFee > 0) parts.push('用球 ¥' + fmtMoney(ballFee))
  var detailLine = parts.length > 0
    ? (parts.join(' + ') + ' = 合计 ¥' + fmtMoney(totalFee))
    : '尚未填写费用'

  var lines = [
    '🎾 今日网球 AA 账单',
    '球场：' + venue + (date ? ('（' + date + '）') : ''),
    '明细：' + detailLine,
    '均摊：' + headcount + ' 人，人均 ¥' + fmtMoney(perPerson)
  ]
  if (players.length > 0) {
    lines.push('参与：' + players.join(' / '))
  }

  return {
    courtFee: courtFee,
    ballFee: ballFee,
    totalFee: totalFee,
    headcount: headcount,
    perPerson: perPerson,
    totalText: fmtMoney(totalFee),
    perPersonText: fmtMoney(perPerson),
    detailLine: detailLine,
    copyText: lines.join('\n')
  }
}

module.exports = {
  INTENT_LABELS: INTENT_LABELS,
  LEVEL_LABELS: LEVEL_LABELS,
  parseFee: parseFee,
  fmtMoney: fmtMoney,
  buildAaBill: buildAaBill
}
