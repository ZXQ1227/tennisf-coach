const assert = require('assert')
const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')

const h5 = read('cloudfunctions/h5AskCoach/index.js')
const tips = read('cloudfunctions/getTrainingTips/index.js')
const snapshot = read('cloudfunctions/saveScoreSnapshot/index.js')
const score = read('cloudfunctions/updateLiveScore/index.js')
const session = read('pages/training-session/training-session.js')
const ingest = read('cloudfunctions/ingestWorkout/index.js')
const healthToken = read('cloudfunctions/generateHealthSyncToken/index.js')
const gear = read('pages/gear/gear.js')
const cloudbase = JSON.parse(read('cloudbaserc.json'))

assert.match(h5, /event\.isBase64Encoded/)
assert.match(h5, /body\.action === 'bootstrap'/)
assert.match(h5, /'Access-Control-Allow-Headers': 'Authorization, Content-Type'/)
assert.match(h5, /launchQuestion: typeof tokenDoc\.initialQuestion/)
assert.doesNotMatch(h5, /body\.systemPrompt/)

assert.match(tips, /highball: '高压球'/)
assert.match(tips, /Object\.prototype\.hasOwnProperty\.call\(TYPE_LABELS, event\.trainingType\)/)
assert.doesNotMatch(session, /ntrpLevel: player\.ntrpLevel/)

assert.match(snapshot, /'5\.0': 92/)
assert.match(snapshot, /scoreSnapshotSessionIds/)
assert.match(snapshot, /db\.runTransaction/)
assert.match(score, /仅创建者或裁判可修改比分/)
assert.match(score, /liveScore\.v !== expectV \+ 1/)
assert.match(ingest, /ALLOWED_SOURCES/)
assert.match(ingest, /cloud\.init\(\{ env: 'cloud1-d0g1q4d5p6fc28083' \}\)/)
assert.match(ingest, /workout_ingested_/)
assert.match(ingest, /同步授权码无效，请在小程序重新生成/)
assert.match(ingest, /同步授权码已过期，请在小程序重新生成/)
assert.match(ingest, /同步授权码已使用，请在小程序重新生成/)
// 授权码只能在训练数据校验通过后消费，且入库失败必须归还，否则用户重试时
// 只会看到「已失效」，看不到真实失败原因（线上踩过：先消费后校验 + 事务失败）
assert.match(ingest, /releaseSyncToken/)
assert.match(ingest, /await releaseSyncToken\(\)/)
assert.ok(
  ingest.indexOf('缺少健康数据授权记录') < ingest.indexOf("where({ token: syncToken, used: false }).update"),
  'ingestWorkout 必须先校验训练数据、再消费授权码'
)
// CloudBase 的 .doc(id).set() 不能在 data 里再带 _id（报 -501007 不能更新_id的值，
// 整条事务回滚），文档 id 已经由 .doc() 指定
assert.doesNotMatch(ingest, /_id:\s*workoutId/)
assert.doesNotMatch(ingest, /_id:\s*eventId/)
// 全量兜底：.add({ data: { _id } }) 允许，但 .set({ data: { _id } }) 一定失败（-501007）
for (const file of collectJs(path.join(root, 'cloudfunctions'), 'cloudfunctions/')) {
  if (file.indexOf('node_modules/') !== -1) continue
  const src = read(file)
  const re = /\.set\(\{\s*data:\s*\{[\s\S]{0,600}?\}[\s\S]{0,20}?\}\)/g
  let m
  while ((m = re.exec(src)) !== null) {
    assert.doesNotMatch(
      m[0],
      /\b_id\s*:/,
      file + ' 的 .set({ data }) 里出现了 _id，CloudBase 会报 -501007「不能更新_id的值」'
    )
  }
}
assert.match(ingest, /sessionId/)
assert.match(ingest, /\(request && request\.syncToken\) \|\| input\.syncToken/)
assert.match(ingest, /ensureHealthSyncTokensCollection\(\)/)
assert.match(ingest, /ensureIngestCollections\(\)/)
assert.match(ingest, /同步授权校验失败/)
assert.match(ingest, /error\.errCode === -501001/)
assert.match(ingest, /DATABASE_COLLECTION_ALREADY_EXIST/)
assert.match(ingest, /workouts.*workout_events.*memories/)
// headers 透传：必须保留 request.headers（被 request = JSON.parse 覆盖之前 Object.assign 回去），
// 否则 X-Debug-Bypass / 鉴权 / 用户标识都会丢失
assert.match(ingest, /Object\.assign\(\{\}, parsed, \{ headers: request\.headers/)
assert.match(healthToken, /ensureHealthSyncTokensCollection\(db\)/)
assert.match(healthToken, /生成同步授权失败/)
assert.match(gear, /generateHealthSyncToken/)
assert.match(gear, /content: '授权码：\\n' \+ result\.token/)
// initCollections 必须把 workouts/workout_events/memories 也建好，避免 -502005
const initSrc = read('cloudfunctions/initCollections/index.js')
assert.match(initSrc, /'workouts'/)
assert.match(initSrc, /'workout_events'/)
assert.match(initSrc, /'memories'/)

// wx.showModal 的 confirmText / cancelText 最多 4 个字符，超出会导致弹窗静默失败
function collectJs(dirPath, prefix) {
  const out = []
  for (const entry of fs.readdirSync(dirPath)) {
    const full = path.join(dirPath, entry)
    if (fs.statSync(full).isDirectory()) out.push(...collectJs(full, prefix + entry + '/'))
    else if (entry.endsWith('.js')) out.push(prefix + entry)
  }
  return out
}
for (const file of collectJs(path.join(root, 'pages'), 'pages/')) {
  const src = read(file)
  const re = /(confirmText|cancelText)\s*:\s*'([^']*)'/g
  let m
  while ((m = re.exec(src)) !== null) {
    assert.ok(
      m[2].length <= 4,
      file + ' 的 ' + m[1] + " '" + m[2] + "' 超过 4 个字符，wx.showModal 会失败导致弹窗不显示"
    )
  }
}

// 剪贴板属于「隐私接口」，必须同时满足两点，否则真机上会静默无响应：
//   1) 必须挂载隐私弹窗回调 —— 注册过 wx.onNeedPrivacyAuthorization 后，
//      用户未同意授权时调用会一直 pending（既无 success 也无 fail），
//      漏挂的页面表现为「点了没反应」（gear 页踩过这个坑）；
//   2) 必须有 fail 回调 —— 未在《用户隐私保护指引》声明「剪切板」信息类型时，
//      真机会直接 fail（setClipboardData:fail api scope is not declared ...），
//      无 fail 回调则完全没有任何反馈。
const appSrc = read('app.js')
assert.match(appSrc, /bindPrivacyPopup: function/)
assert.match(appSrc, /resolve\(\{ event: 'agree', buttonId: buttonId \}\)/)
const copyFnStart = appSrc.indexOf('copyText: function')
assert.ok(copyFnStart > -1, 'app.js 缺少统一的 copyText 实现')
const copyFnBody = appSrc.slice(copyFnStart, copyFnStart + 1600)
assert.match(copyFnBody, /fail: function/, 'app.js 的 copyText 缺少 fail 回调，复制失败时不会有任何提示')

for (const file of collectJs(path.join(root, 'pages'), 'pages/')) {
  const src = read(file)
  if (/setClipboardData\(|\.copyText\(/.test(src)) {
    assert.match(
      src,
      /(?:^|[^\w])bindPrivacyPopup\(/m,
      file + ' 调用了剪贴板接口但未挂载隐私弹窗回调（bindPrivacyPopup），真机上调用会一直 pending、点了没反应'
    )
  }
  if (/setClipboardData\(/.test(src)) {
    assert.match(
      src,
      /setClipboardData\(\{[\s\S]{0,1200}?fail:/,
      file + ' 的 wx.setClipboardData 缺少 fail 回调，失败时将没有任何反馈'
    )
  }
  const wxmlPath = file.replace(/\.js$/, '.wxml')
  if (!fs.existsSync(path.join(root, wxmlPath))) continue
  const wxmlSrc = read(wxmlPath)
  const handlerRe = /bindagreeprivacyauthorization="(\w+)"/g
  let hit
  while ((hit = handlerRe.exec(wxmlSrc)) !== null) {
    assert.ok(
      new RegExp('\\b' + hit[1] + '\\s*:\\s*function').test(src),
      file + ' 缺少隐私授权回调 ' + hit[1] + '，点击弹窗「同意」无法完成授权'
    )
  }
}
for (const fn of ['ingestWorkout', 'getWorkoutHistory', 'generateHealthSyncToken']) {
  const pkg = JSON.parse(read('cloudfunctions/' + fn + '/package.json'))
  assert.strictEqual(pkg.dependencies['wx-server-sdk'], '~2.6.3')
}
// The deployed function is Event with its existing HTTP access route; changing its type breaks code-only updates.
assert.strictEqual(cloudbase.functions.find((fn) => fn.name === 'ingestWorkout').type, 'Event', '保持已核验的云端函数类型，HTTP 接入不依赖转换为 HTTP 函数')
assert.strictEqual(cloudbase.functions.find((fn) => fn.name === 'getOpenId').installDependency, true, '身份函数必须明确安装 wx-server-sdk，不能继承云端旧的禁用值')

const coach = read('coach.html')
assert.match(coach, /action:'bootstrap', token:launchToken/)
assert.match(coach, /'Authorization':\s*'Bearer '\s*\+\s*STATE\.sessionToken/)
assert.match(coach, /history\.replaceState/)
assert.doesNotMatch(coach, /params\.get\('q'\)/)

console.log('regression: ok')
