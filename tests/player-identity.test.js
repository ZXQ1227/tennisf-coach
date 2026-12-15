'use strict'
const assert = require('assert')
const fs = require('fs')
const path = require('path')

const catalog = require('../utils/equipment-catalog')
const identity = require('../utils/player-identity')
const gearHealth = require('../utils/gear-health')
const serverIdentity = require('../cloudfunctions/saveGear/identity')
const core = require('../cloudfunctions/playerData/core')
const pubEvidence = require('../cloudfunctions/getPublicProfile/evidence')

const ROOT = path.resolve(__dirname, '..')
let passed = 0

function test(name, fn) {
  fn()
  passed++
  console.log('ok ' + name)
}

const NOW = Date.UTC(2026, 11, 10, 10, 0, 0)
const DAY = 86400000

test('老用户装备数据结构无损兼容：自动从 isPrimary 推导初始 playerLoadout 且生成默认角色', () => {
  const legacyPlayer = {
    nickname: '老球友',
    ntrpLevel: '3.5',
    gear: {
      rackets: [
        { id: 'r1', brand: 'Wilson', model: 'Blade 98', weight: '305g', tension: '52磅', isPrimary: false },
        { id: 'r2', brand: 'Babolat', model: 'Pure Aero', weight: '300g', tension: '50磅', isPrimary: true }
      ],
      shoes: [
        { id: 's1', brand: 'Asics', model: 'Gel-Resolution 9', isPrimary: true }
      ],
      devices: [{ id: 'd1', type: 'apple_watch', label: 'AW S9' }]
    }
  }
  const resolved = identity.resolvePlayerIdentity(legacyPlayer)
  assert.strictEqual(resolved.avatarProfile.genderPresentation, 'male')
  assert.strictEqual(resolved.avatarProfile.isDefault, true)
  assert.strictEqual(resolved.loadout.racketId, 'r2')
  assert.strictEqual(resolved.loadout.shoesId, 's1')
  assert.strictEqual(resolved.equipped.racket.brand, 'Babolat')
  assert.strictEqual(resolved.equipped.shoes.brand, 'Asics')
  assert.strictEqual(resolved.gear.devices.length, 1)
})

test('防覆盖兼容：旧版 saveGear({ gear }) 整对象提交不会清除新增服装、配件及照片/配色字段', () => {
  const existingGear = {
    schemaVersion: 2,
    rackets: [
      {
        id: 'r1', brand: 'Wilson', model: 'Blade 98', productVariant: 'v9',
        colorway: '祖母绿', photoFileIds: ['cloud://cloud1-d0g1q4d5p6fc28083.xxx/r1.jpg'],
        isPrimary: true, status: 'active'
      }
    ],
    shoes: [{ id: 's1', brand: 'Asics', model: 'GR9', colorway: '白蓝', isPrimary: true, status: 'active' }],
    apparel: {
      tops: [{ id: 't1', styleKey: 'polo', colorway: '经典白', status: 'active' }],
      bottoms: [{ id: 'b1', styleKey: 'shorts', colorway: '夜场黑', status: 'active' }]
    },
    accessories: [{ id: 'a1', subType: 'cap', slot: 'head', colorway: '经典白', status: 'active' }],
    devices: []
  }
  const existingLoadout = { racketId: 'r1', shoesId: 's1', topId: 't1', bottomId: 'b1', accessoryIds: ['a1'], revision: 3 }
  // 模拟旧客户端只提交 rackets/shoes/devices 且不含新字段
  const legacyIncoming = {
    rackets: [{ id: 'r1', brand: 'Wilson', model: 'Blade 98', tension: '54磅', isPrimary: true }],
    shoes: [{ id: 's1', brand: 'Asics', model: 'GR9', isPrimary: true }],
    devices: [{ id: 'd1', type: 'garmin', label: 'Fenix' }]
  }
  const merged = serverIdentity.mergeLegacyGearPayload(existingGear, existingLoadout, legacyIncoming, NOW)
  assert.strictEqual(merged.gear.rackets[0].tension, '54磅')
  assert.strictEqual(merged.gear.rackets[0].colorway, '祖母绿')
  assert.strictEqual(merged.gear.rackets[0].photoFileIds.length, 1)
  assert.strictEqual(merged.gear.apparel.tops.length, 1)
  assert.strictEqual(merged.gear.apparel.bottoms.length, 1)
  assert.strictEqual(merged.gear.accessories.length, 1)
  assert.strictEqual(merged.loadout.topId, 't1')
  assert.strictEqual(merged.loadout.accessoryIds[0], 'a1')
  assert.strictEqual(merged.loadout.revision, 4)
})

test('换装隔离、isPrimary 同步与并发乐观锁保护，联动 gear-health 球线时长准确统计', () => {
  const gear = {
    rackets: [
      { id: 'r1', brand: 'Wilson', model: 'Blade 98', stringType: 'poly', strungAt: gearHealth.formatDateYmd(NOW - 5 * DAY), isPrimary: true, status: 'active' },
      { id: 'r2', brand: 'Babolat', model: 'Pure Aero', stringType: 'poly', strungAt: gearHealth.formatDateYmd(NOW - 5 * DAY), isPrimary: false, status: 'active' }
    ],
    shoes: [{ id: 's1', brand: 'Asics', model: 'GR9', isPrimary: true, status: 'active' }],
    apparel: { tops: [{ id: 't1', styleKey: 'polo', status: 'active' }], bottoms: [] },
    accessories: [],
    devices: []
  }
  const loadout = { racketId: 'r1', shoesId: 's1', topId: 't1', bottomId: null, accessoryIds: [], revision: 2 }

  // 并发版本冲突拒绝
  assert.throws(() => serverIdentity.applyExplicitLoadout(gear, loadout, { racketId: 'r2' }, 1, NOW), /请刷新后重试/)

  // 仅更换球拍，不影响球鞋和上装，同时同步 isPrimary
  const updated = serverIdentity.applyExplicitLoadout(gear, loadout, { racketId: 'r2' }, 2, NOW)
  assert.strictEqual(updated.loadout.racketId, 'r2')
  assert.strictEqual(updated.loadout.shoesId, 's1')
  assert.strictEqual(updated.loadout.topId, 't1')
  assert.strictEqual(updated.loadout.revision, 3)
  assert.strictEqual(updated.gear.rackets.find(r => r.id === 'r1').isPrimary, false)
  assert.strictEqual(updated.gear.rackets.find(r => r.id === 'r2').isPrimary, true)

  // 验证 gear-health 按新主力拍 r2 累加时长，r1 不计次
  const logs = [{ occurredAt: NOW - DAY, durationSec: 16 * 3600 }]
  const report = gearHealth.computeGearHealthReport(updated.gear, logs, [], NOW, updated.loadout)
  assert.strictEqual(report.rackets.find(r => r.id === 'r2').health.status, 'overdue')
  assert.strictEqual(report.rackets.find(r => r.id === 'r1').health.usedHours, 0)
})

test('归档当前穿戴装备自动顺延/清理穿戴引用，禁止穿戴已归档或不属于自己的装备', () => {
  const gear = {
    rackets: [
      { id: 'r1', brand: 'Wilson', model: 'Blade 98', isPrimary: true, status: 'active' },
      { id: 'r2', brand: 'Yonex', model: 'EZONE 98', isPrimary: false, status: 'active' }
    ],
    shoes: [],
    apparel: { tops: [], bottoms: [] },
    accessories: [],
    devices: []
  }
  const loadout = { racketId: 'r1', shoesId: null, topId: null, bottomId: null, accessoryIds: [], revision: 1 }

  const archived = serverIdentity.mutateGearStatusOrDelete(gear, loadout, 'racket', 'r1', 'archive', NOW)
  assert.strictEqual(archived.gear.rackets.find(r => r.id === 'r1').status, 'archived')
  assert.strictEqual(archived.loadout.racketId, 'r2')
  assert.strictEqual(archived.gear.rackets.find(r => r.id === 'r2').isPrimary, true)

  // 禁止穿戴已归档装备或未知 ID
  assert.throws(() => serverIdentity.applyExplicitLoadout(archived.gear, archived.loadout, { racketId: 'r1' }, archived.loadout.revision, NOW), /不存在或已归档/)
  assert.throws(() => serverIdentity.applyExplicitLoadout(archived.gear, archived.loadout, { racketId: 'foreign_racket' }, archived.loadout.revision, NOW), /不存在或已归档/)
})

test('真实装备映射等级严格校验：经典型号 exact，未知品牌型号降级 generic，不虚标精确还原', () => {
  const blade = catalog.resolveAssetMapping('racket', { brand: 'Wilson', model: 'Blade 98', productVariant: 'v9' })
  assert.strictEqual(blade.matchLevel, 'exact')
  assert.strictEqual(blade.assetId, 'racket_blade_v9')

  const aero = catalog.resolveAssetMapping('racket', { brand: 'Babolat', model: 'Pure Aero' })
  assert.strictEqual(aero.matchLevel, 'exact')
  assert.strictEqual(aero.assetId, 'racket_pure_aero')

  const unknown = catalog.resolveAssetMapping('racket', { brand: 'SmallBrand', model: 'X100', colorway: '电光蓝' })
  assert.strictEqual(unknown.matchLevel, 'generic')
  assert.strictEqual(unknown.assetId, 'racket_generic')

  const gr9 = catalog.resolveAssetMapping('shoe', { brand: 'Asics', model: 'Gel-Resolution 9' })
  assert.strictEqual(gr9.matchLevel, 'exact')

  const otherAcc = catalog.resolveAssetMapping('accessory', { subType: 'other', brand: 'Nike' })
  assert.strictEqual(otherAcc.matchLevel, 'pending')
})

test('公开主页脱敏边界：仅透出角色形象与当前穿戴涂装文字，严格剔除实物照片、私密备注与手表设备', () => {
  const rawGear = {
    rackets: [
      {
        id: 'r1', brand: 'Wilson', model: 'Blade 98', productVariant: 'v9', colorway: '祖母绿',
        notes: '手腕疼时降到48磅', photoFileIds: ['cloud://cloud1-d0g1q4d5p6fc28083.xxx/secret.jpg'],
        strungAt: '2026-12-01', isPrimary: true, status: 'active'
      },
      { id: 'r2', brand: 'Head', model: 'Speed', isPrimary: false, status: 'active' }
    ],
    shoes: [],
    apparel: { tops: [{ id: 't1', styleKey: 'polo', colorway: '经典白', status: 'active' }], bottoms: [] },
    accessories: [],
    devices: [{ id: 'd1', type: 'apple_watch', label: 'My Watch' }]
  }
  const rawLoadout = { racketId: 'r1', shoesId: null, topId: 't1', bottomId: null, accessoryIds: [] }
  const projected = pubEvidence.buildPublicGearProjection(rawGear, rawLoadout)
  assert.strictEqual(projected.gear.rackets.length, 1)
  assert.strictEqual(projected.gear.rackets[0].notes, undefined)
  assert.strictEqual(projected.gear.rackets[0].photoFileIds, undefined)
  assert.strictEqual(projected.gear.rackets[0].strungAt, undefined)
  assert.strictEqual(projected.gear.devices.length, 0)

  const pub = identity.buildPublicIdentity({
    avatarProfile: { genderPresentation: 'female', appearance: { skinTone: 'fair', hairStyle: 'high_pony', hairColor: '#232328' } },
    gear: projected.gear,
    playerLoadout: projected.playerLoadout
  })
  assert.strictEqual(pub.avatarProfile.genderPresentation, 'female')
  assert.strictEqual(pub.equipped.racket.displayTitle, 'Wilson Blade 98')
  assert.strictEqual(pub.equipped.racket.photoFileIds, undefined)
  assert.strictEqual(pub.hasAnyGear, true)
})

test('补齐 footwork 步伐校准协议：单人有场即可推荐、校验并产出 6 项完整技能观测', () => {
  const player = { playerId: 'p1', ntrpLevel: '3.0', goals: ['提升步伐'], weaknesses: [], injuries: [] }
  const emptyProfile = core.buildProfile(player, [], [], [], NOW)
  // 单人无搭档、有场地可推荐步伐校准协议
  const rec = core.recommend(emptyProfile, player, { trainingType: 'footwork', hasCourt: true, hasPartner: false })
  assert.strictEqual(rec.status, 'ready')
  assert.ok(rec.protocol && rec.protocol.id === 'footwork.recovery.v1')

  const validSession = core.validateTraining({
    sessionId: 'fw-001',
    trainingType: 'footwork',
    durationSec: 900,
    occurredAt: NOW - 3600000,
    drills: [{ protocolId: 'footwork.recovery.v1', attempts: 20, successes: 16 }]
  }, NOW)
  const observedProfile = core.buildProfile(player, [validSession], [], [], NOW)
  assert.strictEqual(observedProfile.capabilities.footwork.state, 'observed')
  assert.strictEqual(observedProfile.capabilities.footwork.metrics[0].numerator, 16)

  const ev = pubEvidence.formatPublicEvidence(observedProfile, { changeSeq: 0 }, player, NOW)
  const fw = ev.capabilities.find(c => c.type === 'footwork')
  assert.ok(fw && fw.protocolName === '分腿移位回位校准' && fw.pct === 80)
})

test('视觉资产包完整性：所有引用的 3D 卡通资产文件真实存在且体积控制在轻量范围内', () => {
  const paths = new Set([
    identity.DEFAULT_STAGE_IMAGES.male,
    identity.DEFAULT_STAGE_IMAGES.female
  ])
  catalog.RACKET_CATALOG.forEach(r => paths.add(r.displayImage))
  catalog.SHOE_CATALOG.forEach(s => paths.add(s.displayImage))

  let totalBytes = 0
  for (const rel of paths) {
    const abs = path.join(ROOT, rel.replace(/^\//, ''))
    assert.ok(fs.existsSync(abs), '缺少视觉资产文件: ' + rel)
    totalBytes += fs.statSync(abs).size
  }
  assert.ok(totalBytes < 400 * 1024, '新增视觉资产总体积应小于 400KB，当前: ' + totalBytes)
})

console.log('player-identity: ' + passed + ' passed')
