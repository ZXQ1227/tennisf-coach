'use strict'
const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')
const root = path.resolve(__dirname, '..')
const tests = ['scoring', 'point-shape', 'regression', 'profile-core', 'profile-service', 'training-pages', 'records-report', 'service-error', 'p0-features', 'player-identity']

function run(args) {
  const result = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8' })
  process.stdout.write(result.stdout || '')
  process.stderr.write(result.stderr || '')
  if (result.status !== 0) process.exit(result.status || 1)
}

run(['tools/sync-profile-signals.js', '--check'])
run(['tools/sync-h5-coach.js', '--check'])
for (const test of tests) run(['tests/' + test + '.test.js'])

let jsFiles = 0
let jsonFiles = 0
function inspect(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.git', '.workbuddy'].includes(entry.name)) continue
    const filename = path.join(dir, entry.name)
    if (entry.isDirectory()) inspect(filename)
    else if (filename.endsWith('.js')) { run(['--check', filename]); jsFiles++ }
    else if (filename.endsWith('.json')) { JSON.parse(fs.readFileSync(filename, 'utf8')); jsonFiles++ }
  }
}
inspect(root)
console.log('PASS: ' + tests.length + ' test scripts; ' + jsFiles + ' JavaScript files; ' + jsonFiles + ' JSON files.')
