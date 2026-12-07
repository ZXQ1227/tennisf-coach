'use strict'
const assert = require('assert')
const { toUserError } = require('../utils/service-error')
const api = require('../utils/player-data')
const raw = 'cloud.callFunction:fail Error: errCode: -501000 | errMsg: FunctionName parameter could not be found. https://docs.cloudbase.net/error-code/basic/FUNCTION_NOT_FOUND (callId: example) (trace: system error)'
let passed = 0
async function test(name, fn) { await fn(); passed++; console.log('ok ' + name) }
async function run() {
  await test('截图中的函数不存在错误变成短提示，不展示URL、调用ID或堆栈', () => {
    const error = toUserError({ errCode: -501000, errMsg: raw })
    assert.strictEqual(error.code, 'SERVICE_NOT_DEPLOYED')
    assert.ok(error.message.length < 40)
    assert.doesNotMatch(error.message, /cloud|errCode|FUNCTION|https|trace|callId/i)
  })
  await test('数据库未就绪与网络超时提供对应的可操作反馈', () => {
    assert.strictEqual(toUserError(new Error('database collection not exist')).code, 'SERVICE_NOT_READY')
    assert.match(toUserError(new Error('request timeout')).message, /网络连接不稳定/)
  })
  await test('已知业务错误保留，未知内部错误不泄露到用户界面', () => {
    assert.strictEqual(toUserError(new Error('档案已更新，请刷新训练建议')).message, '档案已更新，请刷新训练建议')
    assert.doesNotMatch(toUserError(new Error('TypeError: cannot read private internal config')).message, /TypeError|private/)
    assert.strictEqual(toUserError(toUserError(new Error(raw))).code, 'SERVICE_NOT_DEPLOYED')
  })
  await test('实际API调用的传输失败被统一转换', async () => {
    global.wx = { cloud: { async callFunction() { throw { errCode: -501000, errMsg: raw } } } }
    await assert.rejects(api.request('recommend'), error => error.userFacing && error.code === 'SERVICE_NOT_DEPLOYED')
  })
  await test('服务端返回的内部数据库错误也不会直接显示', async () => {
    global.wx = { cloud: { async callFunction() { return { result: { error: 'database collection not exist, requestId: example' } } } } }
    await assert.rejects(api.request('context'), error => error.code === 'SERVICE_NOT_READY' && !error.message.includes('requestId'))
  })
  await test('待同步记录的身份请求失败同样显示短提示', async () => {
    global.wx = { cloud: { async callFunction() { throw new Error(raw) } } }
    await assert.rejects(api.retryPending(), error => error.code === 'SERVICE_NOT_DEPLOYED')
  })
  await test('已取得本人最新档案且没有待同步训练时，不额外调用身份接口', async () => {
    let requests = 0
    global.wx = { getStorageSync: () => ({}), cloud: { async callFunction() { requests++; throw new Error(raw) } } }
    assert.strictEqual(await api.retryPending('verified-owner'), 0)
    assert.strictEqual(requests, 0)
  })
  console.log('service-error: ' + passed + ' passed')
}
run().catch(error => { console.error(error); process.exitCode = 1 })
