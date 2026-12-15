const cloud = require('wx-server-sdk')
cloud.init({ env: 'cloud1-d0g1q4d5p6fc28083' })

function isAdmin(openId) {
  const allowed = (process.env.ADMIN_OPENIDS || '').split(',').map(function(id) { return id.trim() }).filter(Boolean)
  return !!openId && allowed.indexOf(openId) !== -1
}

exports.main = async () => {
  const { OPENID } = cloud.getWXContext()
  if (!isAdmin(OPENID)) return { error: 'forbidden' }
  const db = cloud.database()
  const collections = ['invitations', 'health_sync_tokens', 'workouts', 'workout_events', 'memories', 'training_sessions', 'match_results', 'player_profiles', 'player_profile_state', 'profile_update_jobs', 'training_recommendations', 'video_assets', 'frame_sets', 'evidence_frames', 'motion_analyses', 'analysis_tasks']

  const results = []
  for (const name of collections) {
    try {
      await db.createCollection(name)
      results.push({ name, status: 'created' })
    } catch (e) {
      if (e.errCode === -501001 || e.code === 'DATABASE_COLLECTION_ALREADY_EXIST' || /already exist|已存在/i.test(e.message || '')) results.push({ name, status: 'already_exists' })
      else return { error: '集合初始化失败：' + name, results, detail: e.message }
    }
  }
  return { results }
}
