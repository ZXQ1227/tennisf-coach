const cloud = require('wx-server-sdk')
const identity = require('./identity')
cloud.init({ env: 'cloud1-d0g1q4d5p6fc28083' })

const VALID_BODY_TAGS = {
  good: '状态良好',
  elbow: '手肘微酸',
  wrist: '手腕发紧',
  shoulder: '肩部疲劳',
  knee: '膝盖/脚踝酸'
}
const MAX_CHECKINS = 30

async function readPlayerDoc(ref) {
  try {
    const res = await ref.get()
    return (res && res.data) || null
  } catch (e) {
    return null
  }
}

exports.main = async function(event) {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) return { error: '请先登录' }
  const db = cloud.database()
  const payload = event || {}
  const now = Date.now()

  try {
    // 1. 赛后 / 练后身体状态轻打卡（私有字段，不进入公开主页）
    if (payload.action === 'saveBodyCheckin') {
      const tag = typeof payload.tag === 'string' ? payload.tag.trim() : ''
      if (!Object.prototype.hasOwnProperty.call(VALID_BODY_TAGS, tag)) {
        return { error: '身体状态标签无效' }
      }
      const source = ['training', 'match', 'gear'].includes(payload.source) ? payload.source : 'training'
      const refId = typeof payload.refId === 'string' ? payload.refId.trim().slice(0, 80) : ''

      let prev = []
      try {
        const res = await db.collection('players').doc(OPENID).field({ bodyCheckins: true }).get()
        if (res && res.data && Array.isArray(res.data.bodyCheckins)) {
          prev = res.data.bodyCheckins
        }
      } catch (e) {}

      const filtered = refId
        ? prev.filter(function(item) { return !(item && item.source === source && item.refId === refId) })
        : prev.slice()
      const next = filtered.slice(-(MAX_CHECKINS - 1))
      const entry = {
        tag: tag,
        label: VALID_BODY_TAGS[tag],
        source: source,
        refId: refId,
        recordedAt: now
      }
      next.push(entry)

      await db.collection('players').doc(OPENID).update({
        data: { bodyCheckins: next, updatedAt: db.serverDate() }
      })
      return { success: true, entry: entry, count: next.length }
    }

    // 2. 保存玩家角色形象（独立更新 avatarProfile，不影响装备；兼容老文档未以 OPENID 为 _id 的情况）
    if (payload.action === 'saveAvatar') {
      const avatarProfile = identity.sanitizeAvatarProfile(payload.avatarProfile, now)
      const ref = db.collection('players').doc(OPENID)
      const existing = await readPlayerDoc(ref)
      if (existing) {
        await ref.update({
          data: { avatarProfile: avatarProfile, updatedAt: db.serverDate() }
        })
      } else {
        let legacy = null
        try {
          const rows = await db.collection('players').where({ _openid: OPENID }).limit(1).get()
          legacy = (rows && rows.data && rows.data[0]) || null
        } catch (e) {}
        const preserved = Object.assign({}, legacy || {})
        delete preserved._id
        await ref.set({
          data: Object.assign(preserved, { avatarProfile: avatarProfile, updatedAt: db.serverDate() })
        })
      }
      return { success: true, avatarProfile: avatarProfile }
    }

    // 3. 更新当前角色穿戴（事务 + 归属与未归档校验 + 乐观锁 + 同步 isPrimary）
    if (payload.action === 'saveLoadout') {
      let result = null
      await db.runTransaction(async function(tx) {
        const ref = tx.collection('players').doc(OPENID)
        const doc = await readPlayerDoc(ref)
        if (!doc) throw new Error('请先完成球员档案')
        result = identity.applyExplicitLoadout(
          doc.gear,
          doc.playerLoadout,
          payload.loadout || {},
          payload.expectedRevision,
          now
        )
        await ref.update({
          data: {
            gear: result.gear,
            playerLoadout: result.loadout,
            updatedAt: db.serverDate()
          }
        })
      })
      return { success: true, gear: result.gear, playerLoadout: result.loadout }
    }

    // 4. 新增/编辑单件装备（不覆盖其他品类，支持 equipNow 同步穿戴）
    if (payload.action === 'upsertGearItem') {
      let result = null
      await db.runTransaction(async function(tx) {
        const ref = tx.collection('players').doc(OPENID)
        const doc = await readPlayerDoc(ref)
        if (!doc) throw new Error('请先完成球员档案')
        result = identity.upsertGearItemState(
          doc.gear,
          doc.playerLoadout,
          payload.category,
          payload.item,
          payload.equipNow,
          now
        )
        await ref.update({
          data: {
            gear: result.gear,
            playerLoadout: result.loadout,
            updatedAt: db.serverDate()
          }
        })
      })
      return { success: true, item: result.item, gear: result.gear, playerLoadout: result.loadout }
    }

    // 5. 归档 / 恢复 / 删除单件装备（自动清理或顺延穿戴引用，避免悬空）
    if (['archiveGearItem', 'restoreGearItem', 'deleteGearItem'].includes(payload.action)) {
      const modeMap = { archiveGearItem: 'archive', restoreGearItem: 'restore', deleteGearItem: 'delete' }
      let result = null
      await db.runTransaction(async function(tx) {
        const ref = tx.collection('players').doc(OPENID)
        const doc = await readPlayerDoc(ref)
        if (!doc) throw new Error('请先完成球员档案')
        result = identity.mutateGearStatusOrDelete(
          doc.gear,
          doc.playerLoadout,
          payload.category,
          payload.itemId,
          modeMap[payload.action],
          now
        )
        await ref.update({
          data: {
            gear: result.gear,
            playerLoadout: result.loadout,
            updatedAt: db.serverDate()
          }
        })
      })
      return { success: true, gear: result.gear, playerLoadout: result.loadout }
    }

    // 6. 更新运动设备列表（独立于穿戴装备，保留全部其他装备字段）
    if (payload.action === 'saveDevices') {
      let nextGear = null
      await db.runTransaction(async function(tx) {
        const ref = tx.collection('players').doc(OPENID)
        const doc = await readPlayerDoc(ref)
        if (!doc) throw new Error('请先完成球员档案')
        nextGear = identity.ensureGearStructure(doc.gear)
        nextGear.devices = Array.isArray(payload.devices) ? payload.devices.slice(0, 30) : []
        await ref.update({
          data: { gear: nextGear, updatedAt: db.serverDate() }
        })
      })
      return { success: true, gear: nextGear }
    }

    // 7. 默认兼容动作：旧版整对象 saveGear({ gear }) —— 深度合并保留新增服装/配件及扩展字段，防覆盖！
    let merged = null
    await db.runTransaction(async function(tx) {
      const ref = tx.collection('players').doc(OPENID)
      const doc = await readPlayerDoc(ref)
      if (!doc) throw new Error('请先完成球员档案')
      merged = identity.mergeLegacyGearPayload(doc.gear, doc.playerLoadout, payload.gear, now)
      await ref.update({
        data: {
          gear: merged.gear,
          playerLoadout: merged.loadout,
          updatedAt: db.serverDate()
        }
      })
    })
    return { success: true, gear: merged.gear, playerLoadout: merged.loadout }
  } catch (e) {
    return { error: e.message || '保存失败，请重试' }
  }
}
