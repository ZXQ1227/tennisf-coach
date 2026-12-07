'use strict'
const clone = value => JSON.parse(JSON.stringify(value))
const command = Object.fromEntries(['lte', 'in', 'addToSet', 'inc', 'eq', 'elemMatch'].map(op => [op, value => ({ __op: op, value })]))
function readPath(row, key) { return key.split('.').reduce((v, part) => v && v[part], row) }
function matches(row, filter) {
  return Object.entries(filter).every(([key, expected]) => {
    const value = readPath(row, key)
    if (expected && expected.__op === 'lte') return value <= expected.value
    if (expected && expected.__op === 'in') return expected.value.includes(value)
    if (Array.isArray(value)) return value.includes(expected)
    return value === expected
  })
}
function patch(row, data) {
  for (const [key, value] of Object.entries(data)) {
    const parts = key.split('.'); let target = row
    for (const part of parts.slice(0, -1)) { target[part] = target[part] || {}; target = target[part] }
    const last = parts[parts.length - 1]
    if (value && value.__op === 'inc') target[last] = (target[last] || 0) + value.value
    else if (value && value.__op === 'addToSet') target[last] = Array.from(new Set((target[last] || []).concat([value.value])))
    else target[last] = clone(value)
  }
}
function createDb() {
  const db = { tables: {}, command, failure: null, sequence: 0 }
  function connection(tables) {
    return { collection(name) {
      const table = () => (tables[name] = tables[name] || {})
      const fail = op => { if (db.failure && db.failure(name, op)) throw new Error('simulated infrastructure failure: ' + name) }
      return {
        doc(key) {
          if (typeof key !== 'string' || !key) throw new Error('invalid doc key')
          return {
            async get() { fail('get'); const row = table()[key]; if (!row) { const e = new Error('document not found'); e.code = 'DOCUMENT_NOT_FOUND'; throw e } return { data: Object.assign({ _id: key }, clone(row)) } },
            async set({ data }) { fail('set'); if ('_id' in data) throw new Error('cannot set _id'); table()[key] = clone(data) },
            async update({ data }) { fail('update'); if (!table()[key]) throw new Error('document not found'); patch(table()[key], data); return { stats: { updated: 1 } } }
          }
        },
        where(filter) {
          const query = { offset: 0, count: 100, sort: null,
            where(extra) { filter = Object.assign({}, filter, extra); return query },
            orderBy(key, direction) { query.sort = { key, direction }; return query },
            skip(offset) { query.offset = offset; return query },
            limit(count) { query.count = count; return query },
            async get() {
              fail('query'); let rows = Object.entries(table()).map(([key, value]) => Object.assign({ _id: key }, clone(value))).filter(row => matches(row, filter))
              if (query.sort) rows.sort((a, b) => { const av = readPath(a, query.sort.key); const bv = readPath(b, query.sort.key); return (av < bv ? -1 : av > bv ? 1 : 0) * (query.sort.direction === 'desc' ? -1 : 1) })
              return { data: rows.slice(query.offset, query.offset + query.count) }
            },
            async update({ data }) { fail('updateQuery'); let updated = 0; for (const row of Object.values(table())) if (matches(row, filter)) { patch(row, data); updated++ } return { stats: { updated } } },
            async remove() { fail('remove'); for (const [key,row] of Object.entries(table())) if (matches(row, filter)) delete table()[key] }
          }
          return query
        },
        orderBy(key, direction) { return this.where({}).orderBy(key, direction) },
        async add({ data }) { fail('add'); for (const row of Array.isArray(data) ? data : [data]) table()['generated-' + (++db.sequence)] = clone(row); return { _id: 'generated-' + db.sequence } }
      }
    } }
  }
  db.collection = name => connection(db.tables).collection(name)
  db.serverDate = () => Date.now()
  let tail = Promise.resolve()
  db.runTransaction = fn => {
    const result = tail.then(async () => {
      const working = clone(db.tables)
      let value = await fn(connection(working))
      if (db.retryHook) {
        const hook = db.retryHook; db.retryHook = null
        hook(db.tables)
        const retried = clone(db.tables)
        value = await fn(connection(retried))
        db.tables = retried
        return value
      }
      db.tables = working
      return value
    })
    tail = result.catch(() => {})
    return result
  }
  db.createCollection = async name => { db.tables[name] = db.tables[name] || {} }
  return db
}
module.exports = { createDb }
