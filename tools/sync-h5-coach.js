'use strict'
const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const source = path.join(root, 'h5', 'coach.html')
const target = path.join(root, 'coach.html')
const checkOnly = process.argv.includes('--check')

const sourceContent = fs.readFileSync(source, 'utf8')
const targetContent = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : ''

if (checkOnly) {
  if (sourceContent !== targetContent) {
    console.error('coach.html is out of sync with h5/coach.html. Run: node tools/sync-h5-coach.js')
    process.exit(1)
  }
  console.log('h5/coach.html and coach.html are in sync.')
} else {
  fs.writeFileSync(target, sourceContent, 'utf8')
  console.log('Synced h5/coach.html -> coach.html')
}
