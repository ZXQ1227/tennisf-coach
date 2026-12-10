'use strict'
const crypto = require('crypto')

function hmacSha1(key, data) {
  return crypto.createHmac('sha1', key).update(data).digest('hex')
}

function sha1(data) {
  return crypto.createHash('sha1').update(data).digest('hex')
}

function encodePath(key) {
  return '/' + String(key).split('/').map(function(part) { return encodeURIComponent(part) }).join('/')
}

// 腾讯云 COS 请求签名 v5。返回可直接用于 fetch/https 的 URL 与 Authorization。
function signRequest(method, options) {
  const verb = String(method || '').toLowerCase()
  if (verb !== 'put' && verb !== 'delete' && verb !== 'get') throw new Error('unsupported COS method')
  const bucket = String(options.bucket || '')
  const region = String(options.region || '')
  const secretId = String(options.secretId || '')
  const secretKey = String(options.secretKey || '')
  const key = String(options.key || '')
  if (!bucket || !region || !secretId || !secretKey || !key) throw new Error('COS 配置缺失')

  const expireSec = Math.max(60, Math.min(3600, Number(options.expireSec) || 600))
  const host = bucket + '.cos.' + region + '.myqcloud.com'
  const start = Number(options.nowSec) || Math.floor(Date.now() / 1000)
  const keyTime = start + ';' + (start + expireSec)
  const signKey = hmacSha1(secretKey, keyTime)
  const uri = encodePath(key)
  const httpString = verb + '\n' + uri + '\n\nhost=' + encodeURIComponent(host) + '\n'
  const stringToSign = 'sha1\n' + keyTime + '\n' + sha1(httpString) + '\n'
  const signature = hmacSha1(signKey, stringToSign)
  const authorization = [
    'q-sign-algorithm=sha1',
    'q-ak=' + secretId,
    'q-sign-time=' + keyTime,
    'q-key-time=' + keyTime,
    'q-header-list=host',
    'q-url-param-list=',
    'q-signature=' + signature
  ].join('&')

  // 浏览器不允许手动设置 Host 头；Host 由浏览器/https 自动发送并已被签名。
  return {
    method: verb.toUpperCase(),
    url: 'https://' + host + uri,
    headers: { Authorization: authorization },
    expiresAt: (start + expireSec) * 1000,
    keyTime: keyTime
  }
}

module.exports = { signRequest }
