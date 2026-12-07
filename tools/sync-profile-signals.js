'use strict'
// Each CloudBase function is uploaded separately, so its shared module must live inside its package.
const fs = require('fs')
const path = require('path')
const root = path.resolve(__dirname, '..')
const targets = ['updateLiveScore', 'savePlayer', 'respondInvite', 'ingestWorkout', 'cancelPost']
const source = fs.readFileSync(path.join(root, 'cloudfunctions/playerData/signals.js'), 'utf8')
for (const name of targets) {
  const target = path.join(root, 'cloudfunctions', name, 'profile-signals.js')
  if (process.argv.includes('--check')) {
    if (!fs.existsSync(target) || fs.readFileSync(target, 'utf8') !== source) throw new Error('Shared module out of date: ' + name)
  } else fs.writeFileSync(target, source)
}
const readSource = fs.readFileSync(path.join(root, 'cloudfunctions/playerData/profile-read.js'), 'utf8')
for (const name of ['getTrainingTips', 'h5AskCoach']) {
  const target = path.join(root, 'cloudfunctions', name, 'profile-read.js')
  if (process.argv.includes('--check')) {
    if (!fs.existsSync(target) || fs.readFileSync(target, 'utf8') !== readSource) throw new Error('Shared reader out of date: ' + name)
  } else fs.writeFileSync(target, readSource)
}
console.log('profile shared modules: 7 function packages ' + (process.argv.includes('--check') ? 'verified' : 'updated'))
