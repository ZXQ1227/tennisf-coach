const cloud = require('wx-server-sdk')
const { syncMatches } = require('./matches')
cloud.init({ env: 'cloud1-d0g1q4d5p6fc28083' })

const MAX_LIVE_SCORE_BYTES = 120000
// 撤销栈深度上限，必须与前端 utils/scoring.js 的 MAX_HISTORY 一致
const MAX_HISTORY_DEPTH = 20

function validStringArray(value, maxItems) {
  return Array.isArray(value) && value.length <= maxItems && value.every(function(item) {
    return typeof item === 'string' && item.length <= 40
  })
}

function validateLiveScore(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  let serialized
  try { serialized = JSON.stringify(value) } catch (error) { return false }
  if (Buffer.byteLength(serialized) > MAX_LIVE_SCORE_BYTES) return false

  if (value.gameA !== undefined) {
    if (!validStringArray(value.teamA, 2) || !validStringArray(value.teamB, 2)) return false
    if (!Array.isArray(value.sets) || value.sets.length > 10) return false
    if (!Array.isArray(value.pointLog) || value.pointLog.length > 500) return false
    if (!Array.isArray(value.history) || value.history.length > 50) return false
    if (!Number.isInteger(value.v) || value.v < 0) return false
  }
  return true
}

/**
 * 收集 liveScore 内所有场次的分事件（当前场 + 已存档场次）。
 * 这是产品的核心数据资产：每一分的成因，所有技术指标由它派生。
 */
function collectPointEvents(liveScore) {
  const out = []
  const push = function(events, matchNo) {
    ;(events || []).forEach(function(e) {
      if (!e || !e.type) return
      out.push({
        matchNo: Number(matchNo) || 1,
        setNo: Number(e.setNo) || 1,
        gameNo: Number(e.gameNo) || 0,
        pointNo: Number(e.pointNo) || 0,
        type: String(e.type).slice(0, 20),
        team: e.team === 'B' ? 'B' : 'A',
        player: Number.isInteger(e.player) ? e.player : -1,
        won: !!e.won,
        isTiebreak: !!e.isTiebreak,
        serverTeam: e.serverTeam === 'B' ? 'B' : 'A',
        serverIdx: Number.isInteger(e.serverIdx) ? e.serverIdx : -1,
        isServerPoint: !!e.isServerPoint,
        playerOpenid: typeof e.playerOpenid === 'string' ? e.playerOpenid.slice(0, 64) : '',
        serverOpenid: typeof e.serverOpenid === 'string' ? e.serverOpenid.slice(0, 64) : '',
        ts: Number(e.ts) || 0
      })
    })
  }
  ;(liveScore.matches || []).forEach(function(m) { push(m.perfRecords, m.no) })
  push(liveScore.perfRecords, liveScore.matchNo)
  return out
}

/**
 * 按场次整场替换写入 pointEvents（幂等，天然支持撤销与重开对阵）。
 * 同步失败不阻断结束球局，调用方负责降级。
 */
async function syncPointEvents(db, postId, ownerOpenid, events) {
  if (!events.length) return 0
  const byMatch = {}
  events.forEach(function(e) {
    if (!byMatch[e.matchNo]) byMatch[e.matchNo] = []
    byMatch[e.matchNo].push(e)
  })
  let written = 0
  const matchNos = Object.keys(byMatch)
  for (let mi = 0; mi < matchNos.length; mi++) {
    const matchNo = Number(matchNos[mi])
    await db.collection('pointEvents').where({ postId: postId, matchNo: matchNo }).remove()
    const rows = byMatch[matchNo].map(function(e) {
      return Object.assign({}, e, {
        postId: postId,
        matchNo: matchNo,
        ownerOpenid: ownerOpenid || '',
        createdAt: Date.now()
      })
    })
    for (let i = 0; i < rows.length; i += 100) {
      const chunk = rows.slice(i, i + 100)
      try {
        await db.collection('pointEvents').add({ data: chunk })
      } catch (batchErr) {
        // 批量插入失败时逐条写入，避免整场数据丢失
        for (let j = 0; j < chunk.length; j++) {
          try { await db.collection('pointEvents').add({ data: chunk[j] }) } catch (e2) { /* 跳过坏数据 */ }
        }
      }
      written += chunk.length
    }
  }
  return written
}

/**
 * 存量数据自救。
 *
 * 旧版撤销栈把 perfRecords 的整份副本存进每个 history 快照，
 * 体积随分数呈 O(n²) 增长，单场 20 分左右即撞穿 MAX_LIVE_SCORE_BYTES，
 * 此后连「结束球局」都会失败（死锁）。
 *
 * 这里把事件副本换成等价的长度标记（事件在单场内只追加，撤销语义不变），
 * 若仍然超限则逐级丢弃最老的快照——牺牲撤销深度，保住整场比赛。
 * 注意：pointLog 每局会清空、并非只追加，且体积极小，一律保留完整副本。
 */
function compactHistory(liveScore) {
  const result = { saved: 0, dropped: 0 }
  if (!liveScore || !Array.isArray(liveScore.history)) return result

  liveScore.history.forEach(function(h) {
    if (!h || typeof h !== 'object') return
    if (Array.isArray(h.matches)) delete h.matches
    if (Array.isArray(h.points)) {
      h._pointsLen = h.points.length
      delete h.points
    }
    if (Array.isArray(h.perfRecords)) {
      if (typeof h._perfLen !== 'number') h._perfLen = h.perfRecords.length
      delete h.perfRecords
      result.saved++
    }
  })

  // 深度必须与前端 MAX_HISTORY 对齐，且绝不能超过 validateLiveScore 的 50。
  // 旧版前端上限是 50，存量数据可能正好贴着上限，这里统一收到 20。
  while (liveScore.history.length > MAX_HISTORY_DEPTH) {
    liveScore.history.shift()
    result.dropped++
  }

  // 仍超体积上限：继续丢最老的快照，牺牲撤销深度保住比赛。
  let guard = 0
  while (Buffer.byteLength(JSON.stringify(liveScore)) > MAX_LIVE_SCORE_BYTES &&
         liveScore.history.length > 0 && guard < 100) {
    liveScore.history.shift()
    result.dropped++
    guard++
  }
  return result
}

exports.main = async function(event) {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) return { error: '无法获取用户身份' }
  const db = cloud.database()
  const { postId, liveScore, author, content, expectV, finalize, gameTimestamp, location } = event

  if (!postId || !liveScore) return { error: '缺少参数' }
  const compacted = compactHistory(liveScore)
  if (!validateLiveScore(liveScore)) return { error: '比分数据格式错误' }
  if (compacted.saved || compacted.dropped) {
    console.log('[updateLiveScore] compacted history:', JSON.stringify(compacted), 'postId:', postId)
  }

  try {
    // 服务端权限以数据库当前状态为准，不能相信客户端传来的 referee/roster。
    const postRes = await db.collection('posts').doc(postId).get()
    const post = postRes.data
    if (!post) return { error: '球局不存在' }
    const isCreator = post._openid === OPENID
    const currentReferee = post.liveScore && post.liveScore.referee
    const isReferee = !!(currentReferee && currentReferee.openid && currentReferee.openid === OPENID)
    if (!isCreator && !isReferee) return { error: '仅创建者或裁判可修改比分' }

    const updateData = { liveScore: liveScore }
    if (finalize) {
      updateData.manuallyEnded = true
      updateData.endedAt = liveScore.matchEndedAt || Date.now()
      if (liveScore.gameA !== undefined) {
        const wonA = (liveScore.sets || []).filter(function(s) { return (s.gamesA || 0) > (s.gamesB || 0) }).length
        const wonB = (liveScore.sets || []).filter(function(s) { return (s.gamesB || 0) > (s.gamesA || 0) }).length
        updateData.finalScore = { a: wonA, b: wonB }
      } else {
        updateData.finalScore = { a: liveScore.a || 0, b: liveScore.b || 0 }
      }
    }
    if (Number.isFinite(gameTimestamp) && gameTimestamp > 0) updateData.gameTimestamp = gameTimestamp
    if (typeof location === 'string' && location.trim()) updateData.location = location.trim().slice(0, 100)

    // Score, immutable per-match result, and invalidation jobs share the same commit.
    let conflict = false
    await db.runTransaction(async function(tx) {
      const ref = tx.collection('posts').doc(postId)
      const current = (await ref.get()).data
      const refOpenid = current.liveScore && current.liveScore.referee && current.liveScore.referee.openid
      if (current._openid !== OPENID && refOpenid !== OPENID) throw new Error('仅创建者或裁判可修改比分')
      if (expectV !== undefined && expectV !== null) {
        if (!Number.isInteger(expectV) || liveScore.v !== expectV + 1) throw new Error('比分版本错误')
        if (!current.liveScore || current.liveScore.v !== expectV) { conflict = true; return }
      } else if (current.liveScore && current.liveScore.gameA !== undefined && Number.isInteger(current.liveScore.v)) {
        throw new Error('缺少比分版本')
      }
      if (current.cancelled) throw new Error('球局已取消')
      const prior = current.liveScore || {}
      if ((prior.points || []).length && (prior.matchNo || 1) === (liveScore.matchNo || 1)) {
        const rosterKey = ls => JSON.stringify([ls.teamA, ls.teamB, (ls.roster || []).map(r => r.openid || '')])
        if (rosterKey(prior) !== rosterKey(liveScore)) throw new Error('比赛开始后请通过下一场调整上场人员')
      }
      const participantIds = await syncMatches(tx, current, liveScore, !!finalize)
      await ref.update({ data: Object.assign({}, updateData, { profileParticipantIds: participantIds }) })
    })
    if (conflict) return { conflict: true }

    // 结束球局时把每一分的成因落库，供跨场技术统计与长期成长曲线使用。
    // 失败仅记录日志，不阻断结束球局——比分本身已经保存成功。
    let syncedPoints = 0
    if (finalize) {
      try {
        const events = collectPointEvents(liveScore)
        syncedPoints = await syncPointEvents(db, postId, post._openid, events)
      } catch (syncErr) {
        console.error('[updateLiveScore] syncPointEvents failed:', syncErr)
      }
    }

    // 同步写入比分动态（云端写入，同样不受客户端权限限制）
    if (content) {
      await db.collection('moments').add({
        data: {
          postId: postId,
          type: 'score',
          author: typeof author === 'string' ? author.slice(0, 40) : '球友',
          content: String(content).slice(0, 500),
          imageUrls: [],
          createdAt: Date.now()
        }
      })
    }
    const response = { success: true, syncedPoints: syncedPoints }
    // 发生了存量瘦身：把压缩后的 liveScore 回传，前端同步本地状态，
    // 避免每一分都从膨胀的本地副本重新压缩一遍。
    if (compacted.saved || compacted.dropped) {
      response.compacted = true
      response.compactInfo = compacted
      response.liveScore = liveScore
    }
    return response
  } catch(e) {
    return { error: e.message || '更新失败' }
  }
}

// 仅供本地测试使用（tests/point-shape.test.js），云函数运行时不受影响
exports.__compactHistory = compactHistory
exports.__validateLiveScore = validateLiveScore
