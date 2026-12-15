'use strict'
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const { createDb } = require('./helpers/fake-cloud')
const core = require('../cloudfunctions/h5VideoAsset/core')
const { signRequest } = require('../cloudfunctions/h5VideoAsset/cos-sign')

let pass = 0
async function test(name, fn) { await fn(); pass++; console.log('ok ' + name) }

const validMeta = { filename: 'serve.mp4', mime: 'video/mp4', size: 1024, durationSec: 30 }
const cos = { bucket: 'test-123', region: 'ap-shanghai', secretId: 'sid', secretKey: 'skey', expireSec: 600 }

async function run() {
  await test('仅允许 mp4/mov，扩展名校验先于 MIME', () => {
    assert.strictEqual(core.validateMeta({ filename: 'a.txt', mime: 'video/mp4', size: 10 }).ok, false)
    assert.strictEqual(core.validateMeta({ filename: 'a.MOV', mime: '', size: 10 }).ok, true)
  })

  await test('大小与时长上限拒绝，边界值不伪造', () => {
    assert.strictEqual(core.validateMeta({ filename: 'a.mp4', size: 201 * 1024 * 1024 }).ok, false)
    assert.strictEqual(core.validateMeta({ filename: 'a.mp4', size: 61 }).ok, true)
    assert.strictEqual(core.validateMeta({ filename: 'a.mp4', size: 10, durationSec: 61 }).ok, false)
    assert.strictEqual(core.validateMeta({ filename: 'a.mp4', size: 10, durationSec: 30 }).ok, true)
  })

  await test('文件名清理阻断路径穿越', () => {
    assert.strictEqual(core.sanitizeFilename('../../etc/passwd.mp4'), 'passwd.mp4')
  })

  await test('clientRequestId 重复创建返回同一资产，不产生重复上传', async () => {
    const db = createDb()
    const first = await core.createAsset(db, 'open1', validMeta, { clientRequestId: 'abc12345' })
    const again = await core.createAsset(db, 'open1', validMeta, { clientRequestId: 'abc12345' })
    assert.strictEqual(first.ok, true)
    assert.strictEqual(again.reused, true)
    assert.strictEqual(again.asset._id, first.asset._id)
    const all = await db.collection('video_assets').where({ openId: 'open1' }).get()
    assert.strictEqual(all.data.length, 1)
  })

  await test('资产归属隔离：他人与已删除资产均不可读', async () => {
    const db = createDb()
    const created = await core.createAsset(db, 'open1', validMeta, {})
    const id = created.asset._id
    assert.strictEqual(await core.getAsset(db, 'open2', id), null)
    assert.ok(await core.getAsset(db, 'open1', id))
    await core.deleteAsset(db, 'open1', id, {})
    assert.strictEqual(await core.getAsset(db, 'open1', id), null)
  })

  await test('确认上传校验大小且幂等，fileId 与资产绑定', async () => {
    const db = createDb()
    const created = await core.createAsset(db, 'open1', validMeta, {})
    const id = created.asset._id
    assert.strictEqual((await core.confirmUpload(db, 'open1', id, 9999, 'env1')).ok, false)
    const first = await core.confirmUpload(db, 'open1', id, 1024, 'env1')
    assert.strictEqual(first.asset.status, 'uploaded')
    assert.strictEqual(first.asset.fileId, 'cloud://env1/' + first.asset.cloudPath)
    const again = await core.confirmUpload(db, 'open1', id, 1024, 'env1')
    assert.strictEqual(again.asset.status, 'uploaded')
  })

  await test('删除时级联标记对象存储删除并返回关联集合清单', async () => {
    const db = createDb()
    const created = await core.createAsset(db, 'open1', validMeta, {})
    const id = created.asset._id
    await core.confirmUpload(db, 'open1', id, 1024, 'env1')
    let deletedUrl = ''
    const result = await core.deleteAsset(db, 'open1', id, {
      cos,
      httpDelete: async function(signed) { deletedUrl = signed.url; return { ok: true } }
    })
    assert.strictEqual(result.ok, true)
    assert.strictEqual(result.storageError, null)
    assert.ok(deletedUrl.indexOf('serve-videos') !== -1)
    assert.ok(result.related.indexOf('motion_analyses') !== -1)
    const list = await core.listAssets(db, 'open1')
    assert.strictEqual(list.length, 0)
  })

  await test('列表只返回未删除资产，且不泄露 cloudPath', async () => {
    const db = createDb()
    await core.createAsset(db, 'open1', validMeta, {})
    await core.createAsset(db, 'open2', validMeta, {})
    const list = await core.listAssets(db, 'open1', 50)
    assert.strictEqual(list.length, 1)
    assert.strictEqual(list[0].cloudPath, undefined)
    assert.strictEqual(list[0].openId, undefined)
  })

  await test('COS 上传票据：签名稳定、路径编码、不含 Host 头', () => {
    const options = Object.assign({}, cos, { key: 'serve-videos/open1/a b.mp4', nowSec: 1000 })
    const a = signRequest('put', options)
    const b = signRequest('put', options)
    assert.strictEqual(a.headers.Authorization, b.headers.Authorization)
    assert.ok(a.url.indexOf('https://test-123.cos.ap-shanghai.myqcloud.com/') === 0)
    assert.ok(a.url.indexOf('a%20b.mp4') !== -1)
    assert.ok(a.headers.Authorization.indexOf('q-sign-algorithm=sha1') !== -1)
    assert.ok(a.headers.Authorization.indexOf('q-signature=') !== -1)
    assert.strictEqual(Object.prototype.hasOwnProperty.call(a.headers, 'Host'), false)
    assert.strictEqual(core.buildUploadTicket({ cloudPath: 'x.mp4' }, {}).ok, false)
  })

  await test('H5 内联脚本语法可解析且上传入口存在', () => {
    const html = fs.readFileSync(path.resolve(__dirname, '../coach.html'), 'utf8')
    const match = html.match(/<script>([\s\S]*?)<\/script>/)
    assert.ok(match, '未找到内联脚本')
    new Function(match[1])
    for (const token of ['serveVideoFile', 'uploadServeVideo', 'prepareUpload', 'confirmUpload', 'VIDEO_API']) {
      assert.ok(html.indexOf(token) !== -1, '缺少上传入口：' + token)
    }
  })

  console.log('video-asset: ' + pass + ' tests passed')
}

run().catch(function(error) { console.error(error); process.exit(1) })
