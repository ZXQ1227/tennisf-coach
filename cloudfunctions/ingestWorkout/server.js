const http = require('http')
const handler = require('./index').main

const server = http.createServer(function(req, res) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    })
    res.end()
    return
  }
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ success: false, error: 'method not allowed' }))
    return
  }
  let body = ''
  req.on('data', function(chunk) { body += chunk })
  req.on('end', async function() {
    let result
    try {
      result = await handler({ body: body, headers: req.headers })
    } catch (error) {
      result = { success: false, error: '请求处理失败' }
    }
    const statusCode = result && result.success ? 200 : (result && result.error && result.error.indexOf('登录') !== -1 ? 401 : 400)
    res.writeHead(statusCode, {
      'Access-Control-Allow-Origin': '*',
      'Content-Type': 'application/json',
    })
    res.end(JSON.stringify(result))
  })
})

server.listen(Number(process.env.PORT || 9000))
