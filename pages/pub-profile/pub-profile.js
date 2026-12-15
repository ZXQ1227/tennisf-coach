var identity = require('../../utils/player-identity')

var LEVEL_MAP = {
  beginner:     { label: '新手', range: '2.0-2.5', color: '#4ECDC4' },
  intermediate: { label: '进阶', range: '3.0-3.5', color: '#F7B731' },
  advanced:     { label: '竞技', range: '4.0+',    color: '#FF6B6B' }
}
var STYLE_LABEL = {
  steady: '稳健型', aggressive: '进攻型', allround: '全能型', defensive: '防守型'
}
var COLORS = ['#2BB673', '#4ECDC4', '#F7B731', '#A29BFE', '#FF6B6B']

Page({
  data: {
    loading: true,
    error: false,
    notFound: false,
    nickname: '',
    avatarColor: '#2BB673',
    avatarUrl: '',
    nicknameInitial: '?',
    levelInfo: null,
    selfNtrpText: '',
    styleLabel: '',
    bio: '',
    totalHours: 0,
    monthCount: 0,
    frequentCourts: [],
    togetherCount: 0,
    evidence: null,
    reliability: null,
    verifiedMatchBadge: '',
    techScores: null,
    insightLine1: '',
    insightLine2: '',
    radarImgSrc: '',
    pubAvatarProfile: null,
    pubEquipped: null,
    pubGearItems: [],
    hasPubGear: false,
  },

  onLoad: function(options) {
    var nickname = decodeURIComponent(options.nickname || '')
    if (!nickname) { wx.navigateBack(); return }
    this.partnerNickname = nickname
    wx.setNavigationBarTitle({ title: nickname })
    var color = COLORS[nickname.charCodeAt(nickname.length - 1) % COLORS.length]
    this.setData({ nickname: nickname, avatarColor: color, nicknameInitial: nickname.slice(-1) || '?' })
    this.loadProfile()
  },

  onShareAppMessage: function() {
    var d = this.data
    var badges = []
    if (d.evidence && d.evidence.activity28d && d.evidence.activity28d.completedMatches > 0) {
      badges.push('实绩' + d.evidence.activity28d.completedMatches + '场')
    } else if (d.evidence && d.evidence.capabilities && d.evidence.capabilities.length > 0) {
      badges.push('专项校准' + d.evidence.capabilities.length + '项')
    }
    if (d.reliability && d.reliability.shortBadge) {
      badges.push(d.reliability.shortBadge)
    }
    var badgePrefix = badges.length > 0 ? '「' + badges.join('·') + '」' : ''
    var levelStr = d.selfNtrpText ? (d.selfNtrpText + ' ') : (d.levelInfo ? ('自评' + d.levelInfo.range + ' ') : '')
    var court = d.frequentCourts && d.frequentCourts[0] ? '常在' + d.frequentCourts[0] + '打球，' : ''
    return {
      title: badgePrefix + levelStr + '球友 ' + d.nickname + '，' + court + '来约一场？',
      path: '/pages/pub-profile/pub-profile?nickname=' + encodeURIComponent(d.nickname)
    }
  },

  loadProfile: async function() {
    var self = this
    this.setData({ loading: true, error: false, notFound: false })
    try {
      var res = await wx.cloud.callFunction({
        name: 'getPublicProfile',
        data: { nickname: this.partnerNickname }
      })
      var result = (res && res.result) || {}

      if (!result.player) {
        this.setData({ loading: false, notFound: true })
        return
      }

      var player      = result.player
      var stats       = result.stats || {}
      var evidence    = result.evidence || null
      var reliability = result.reliability || null
      var levelInfo   = LEVEL_MAP[player.level] || null
      var styleLabel  = STYLE_LABEL[player.playStyle] || ''
      var techScores  = this._computeTechScores(player)

      var selfNtrp = (evidence && evidence.selfReportedNtrp) || player.ntrpLevel || ''
      var selfNtrpText = selfNtrp ? ('自评 NTRP ' + selfNtrp) : (levelInfo ? ('自评 ' + levelInfo.label + ' ' + levelInfo.range) : '')

      var verifiedMatchBadge = ''
      if (evidence && evidence.activity28d && evidence.activity28d.completedMatches > 0) {
        verifiedMatchBadge = '✓ 近28天实绩 ' + evidence.activity28d.completedMatches + ' 场'
      } else if (evidence && evidence.capabilities && evidence.capabilities.length > 0) {
        verifiedMatchBadge = '✓ 专项校准 ' + evidence.capabilities.length + ' 项'
      }

      var SKILL_DESC = {
        forehand: '正手击球稳定有力，底线攻击性强',
        backhand: '反手技术扎实，双边底线均衡',
        serve: '发球是核心得分手段，一发威胁大',
        footwork: '步伐灵活，场上移位覆盖范围广',
        volley: '网前截击手感出众，上网成功率高',
      }
      var STYLE_DESC = {
        steady:     '稳健型打法，耐心稳定，长局能力强',
        aggressive: '进攻型风格，主动制造压力，得分手段丰富',
        allround:   '全能型选手，适应多种打法和对手',
        defensive:  '防守意识出色，失误率低，消耗能力强',
      }
      var insightLine1 = '', insightLine2 = ''
      if (techScores) {
        var skillPairs = ['forehand','backhand','serve','footwork','volley']
          .map(function(k) { return { key: k, val: techScores[k] || 0 } })
        skillPairs.sort(function(a, b) { return b.val - a.val })
        insightLine1 = SKILL_DESC[skillPairs[0].key] || ''
      }
      insightLine2 = STYLE_DESC[player.playStyle] || '技术特点均衡，适合多种搭档风格'

      var pubId = identity.buildPublicIdentity({
        avatarProfile: player.avatarProfile,
        gear: player.publicGear || player.gear,
        playerLoadout: player.playerLoadout
      })
      var pubGearItems = []
      if (pubId.equipped.racket) pubGearItems.push({ slot: '球拍', item: pubId.equipped.racket })
      if (pubId.equipped.shoes) pubGearItems.push({ slot: '球鞋', item: pubId.equipped.shoes })
      if (pubId.equipped.top) pubGearItems.push({ slot: '上装', item: pubId.equipped.top })
      if (pubId.equipped.bottom) pubGearItems.push({ slot: '下装', item: pubId.equipped.bottom })
      ;(pubId.equipped.accessories || []).forEach(function(acc) {
        pubGearItems.push({ slot: '配件', item: acc })
      })

      this.setData({
        loading: false,
        levelInfo: levelInfo,
        selfNtrpText: selfNtrpText,
        styleLabel: styleLabel,
        bio: player.bio || '',
        avatarUrl: player.avatarUrl || '',
        totalHours: stats.totalHours || 0,
        monthCount: stats.monthCount || 0,
        frequentCourts: stats.frequentCourts || [],
        togetherCount: stats.togetherCount || 0,
        evidence: evidence,
        reliability: reliability,
        verifiedMatchBadge: verifiedMatchBadge,
        techScores: techScores,
        insightLine1: insightLine1,
        insightLine2: insightLine2,
        pubAvatarProfile: pubId.avatarProfile,
        pubEquipped: pubId.equipped,
        pubGearItems: pubGearItems,
        hasPubGear: pubId.hasAnyGear,
      }, function() {
        if (techScores) self._drawRadarWithRetry(techScores, 0)
      })
    } catch(e) {
      this.setData({ loading: false, error: true })
    }
  },

  _computeTechScores: function(player) {
    if (player.techScores && player.techScores.forehand) return player.techScores
    var NTRP_BASE = { '1.5': 20, '2.0': 30, '2.5': 38, '3.0': 52, '3.5': 63, '4.0': 75, '4.5': 85, '5.0': 92 }
    var base = NTRP_BASE[player.ntrpLevel] || 40
    var s = { forehand: base, backhand: base, serve: base, footwork: base, volley: base }
    var strengthMap = { '正手': 'forehand', '反手': 'backhand', '发球': 'serve', '截击': 'volley', '步伐': 'footwork' }
    ;(player.strengths || []).forEach(function(k) {
      if (strengthMap[k]) s[strengthMap[k]] = Math.min(95, s[strengthMap[k]] + 20)
    })
    var weakMap = {
      '步伐慢': { footwork: -20 }, '发球无力': { serve: -20 },
      '下网': { forehand: -10, backhand: -10 }, '出界': { forehand: -10, backhand: -10 },
      '不会上旋': { forehand: -15, backhand: -10 }, '心理紧张': { forehand: -5, backhand: -5, serve: -10 },
      '正手不稳': { forehand: -20 }, '反手偏弱': { backhand: -20 },
      '发球不稳': { serve: -20 }, '二发太短': { serve: -15 },
      '网前不自信': { volley: -25 }, '步伐跟不上': { footwork: -20 },
      '方向控制差': { forehand: -10, backhand: -10 }
    }
    ;(player.weaknesses || []).forEach(function(k) {
      var p = weakMap[k] || {}
      Object.keys(p).forEach(function(ax) { s[ax] = Math.max(10, s[ax] + p[ax]) })
    })
    var serveAdjMap = {
      '还在练习稳定发入': -20, '能稳定发入，缺乏威胁': -5,
      '一发有力量，二发较可靠': 10, '发球是主要得分手段': 25
    }
    var serveAdj = serveAdjMap[player.serveAbility] || 0
    if (serveAdj !== 0) s.serve = Math.max(10, Math.min(95, s.serve + serveAdj))
    return s
  },

  _drawRadarWithRetry: function(scores, attempt) {
    var self = this
    var delays = [300, 700, 1500]
    if (attempt >= delays.length) return
    setTimeout(function() {
      wx.createSelectorQuery().in(self).select('#pp-radar').fields({ node: true, size: true }).exec(function(res) {
        if (res && res[0] && res[0].node) {
          self.drawRadarChart(res[0].node, res[0].width, res[0].height, scores)
          wx.canvasToTempFilePath({
            canvas: res[0].node,
            success: function(r) { self.setData({ radarImgSrc: r.tempFilePath }) },
            fail: function() {}
          })
        } else {
          self._drawRadarWithRetry(scores, attempt + 1)
        }
      })
    }, delays[attempt])
  },

  drawRadarChart: function(canvas, W, H, scores) {
    var dpr = wx.getWindowInfo ? wx.getWindowInfo().pixelRatio : 2
    canvas.width = W * dpr; canvas.height = H * dpr
    var ctx = canvas.getContext('2d')
    ctx.scale(dpr, dpr)

    var cx = W / 2, cy = H / 2 + 6, R = Math.min(W, H) * 0.30
    var labels = ['正手', '反手', '发球', '步伐', '截击']
    var keys   = ['forehand', 'backhand', 'serve', 'footwork', 'volley']
    var N = 5
    var angle = function(i) { return (i * 2 * Math.PI / N) - Math.PI / 2 }

    ctx.strokeStyle = 'rgba(178,255,51,0.15)'
    ctx.lineWidth = 1
    for (var ring = 1; ring <= 4; ring++) {
      ctx.beginPath()
      for (var i = 0; i < N; i++) {
        var r = R * ring / 4
        var x = cx + r * Math.cos(angle(i)), y = cy + r * Math.sin(angle(i))
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)
      }
      ctx.closePath(); ctx.stroke()
    }

    ctx.strokeStyle = 'rgba(178,255,51,0.2)'
    for (var i = 0; i < N; i++) {
      ctx.beginPath()
      ctx.moveTo(cx, cy)
      ctx.lineTo(cx + R * Math.cos(angle(i)), cy + R * Math.sin(angle(i)))
      ctx.stroke()
    }

    ctx.beginPath()
    for (var i = 0; i < N; i++) {
      var v = Math.max(0, Math.min(100, scores[keys[i]] || 0)) / 100
      var x = cx + R * v * Math.cos(angle(i)), y = cy + R * v * Math.sin(angle(i))
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)
    }
    ctx.closePath()
    ctx.fillStyle = 'rgba(178,255,51,0.18)'; ctx.fill()
    ctx.strokeStyle = 'rgba(178,255,51,0.85)'; ctx.lineWidth = 2; ctx.stroke()

    ctx.fillStyle = '#B2FF33'
    for (var i = 0; i < N; i++) {
      var v = Math.max(0, Math.min(100, scores[keys[i]] || 0)) / 100
      var x = cx + R * v * Math.cos(angle(i)), y = cy + R * v * Math.sin(angle(i))
      ctx.beginPath(); ctx.arc(x, y, 4, 0, 2 * Math.PI); ctx.fill()
    }

    ctx.fillStyle = 'rgba(255,255,255,0.85)'
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    ctx.font = 'bold 13px PingFang SC'
    var pad = 28
    for (var i = 0; i < N; i++) {
      var a = angle(i)
      var lx = cx + (R + pad) * Math.cos(a), ly = cy + (R + pad) * Math.sin(a)
      ctx.fillText(labels[i], lx, ly)
    }
  },

  inviteToGame: async function() {
    var toNickname = this.partnerNickname
    var player = getApp().globalData.player
    var myNickname = (player && player.nickname) || wx.getStorageSync('nickname') || ''

    if (!myNickname) {
      wx.showToast({ title: '请先创建球员档案', icon: 'none' })
      return
    }

    if (toNickname) {
      wx.setStorageSync('postPrefillNote', '约 ' + toNickname + ' 一起打')
      wx.setStorageSync('postPrefillPartner', toNickname)
    }

    try {
      var res = await wx.cloud.callFunction({
        name: 'sendInvite',
        data: { toNickname: toNickname, fromNickname: myNickname }
      })
      var result = (res && res.result) || {}
      if (result.ok && !result.duplicate) {
        wx.showToast({ title: '已向 ' + toNickname + ' 发出约球邀请', icon: 'none', duration: 2000 })
      }
    } catch(e) {
      // 发送失败不阻断跳转
    }

    wx.navigateTo({ url: '/pages/post/post' })
  }
})
