var catalog = require('../../utils/equipment-catalog')
var identity = require('../../utils/player-identity')

Component({
  properties: {
    avatarProfile: {
      type: Object,
      value: null
    },
    equipped: {
      type: Object,
      value: null
    },
    compact: {
      type: Boolean,
      value: false
    },
    interactive: {
      type: Boolean,
      value: true
    },
    showGearCallouts: {
      type: Boolean,
      value: true
    },
    badgeText: {
      type: String,
      value: ''
    }
  },

  data: {
    stageImage: '/images/identity/avatar-male.jpg',
    imageError: false,
    genderLabel: '男性球员',
    skinHex: '#DF9F73',
    hairLabel: '清爽短发',
    hairHex: '#232328',
    tiltDeg: 0,
    poseMode: 'front_hero',
    racketCard: null,
    shoesBadge: null,
    outfitBadges: [],
    accentGlow: '#B2FF33'
  },

  observers: {
    'avatarProfile, equipped': function(avatarProfile, equipped) {
      this._syncVisual(avatarProfile, equipped)
    }
  },

  lifetimes: {
    attached: function() {
      this._syncVisual(this.properties.avatarProfile, this.properties.equipped)
    }
  },

  methods: {
    _syncVisual: function(rawAvatar, rawEquipped) {
      var av = identity.normalizeAvatarProfile(rawAvatar)
      var gender = av.genderPresentation === 'female' ? 'female' : 'male'
      var stageImage = identity.DEFAULT_STAGE_IMAGES[gender] || identity.DEFAULT_STAGE_IMAGES.male

      var skinMeta = catalog.SKIN_TONES.find(function(s) { return s.key === av.appearance.skinTone }) || catalog.SKIN_TONES[2]
      var hairList = catalog.HAIR_STYLES[gender] || catalog.HAIR_STYLES.male
      var hairMeta = hairList.find(function(h) { return h.key === av.appearance.hairStyle }) || hairList[0]

      var eq = rawEquipped || {}
      var racket = eq.racket || null
      var shoes = eq.shoes || null
      var top = eq.top || null
      var bottom = eq.bottom || null
      var accs = Array.isArray(eq.accessories) ? eq.accessories : []

      var racketCard = racket ? {
        title: racket.displayTitle || identity.formatGearTitle('racket', racket),
        sub: racket.displaySubtitle || (racket.assetMapping && racket.assetMapping.seriesLabel) || '',
        image: (racket.assetMapping && racket.assetMapping.displayImage) || '/images/identity/gear-racket-blade.jpg',
        primaryColor: (racket.assetMapping && racket.assetMapping.primaryColor) || '#1E6B4B',
        accentColor: (racket.assetMapping && racket.assetMapping.accentColor) || '#252B28',
        matchLabel: (racket.assetMapping && racket.assetMapping.shortMatchLabel) || '通用配色',
        matchTone: (racket.assetMapping && racket.assetMapping.matchTone) || 'muted'
      } : null

      var shoesBadge = shoes ? {
        title: shoes.displayTitle || identity.formatGearTitle('shoe', shoes),
        primaryColor: (shoes.assetMapping && shoes.assetMapping.primaryColor) || '#F5F7F5',
        accentColor: (shoes.assetMapping && shoes.assetMapping.accentColor) || '#1E3A5F',
        matchLabel: (shoes.assetMapping && shoes.assetMapping.shortMatchLabel) || '通用配色'
      } : null

      var outfitBadges = []
      if (top) {
        outfitBadges.push({
          slot: 'top',
          label: top.displayTitle || identity.formatGearTitle('top', top),
          color: (top.assetMapping && top.assetMapping.primaryColor) || '#F5F7F5'
        })
      }
      if (bottom) {
        outfitBadges.push({
          slot: 'bottom',
          label: bottom.displayTitle || identity.formatGearTitle('bottom', bottom),
          color: (bottom.assetMapping && bottom.assetMapping.primaryColor) || '#252B28'
        })
      }
      accs.slice(0, 2).forEach(function(a) {
        outfitBadges.push({
          slot: 'accessory',
          label: a.displayTitle || identity.formatGearTitle('accessory', a),
          color: (a.assetMapping && a.assetMapping.primaryColor) || '#F5F7F5'
        })
      })

      var accentGlow = (racketCard && racketCard.primaryColor) || '#B2FF33'

      this.setData({
        stageImage: stageImage,
        imageError: false,
        genderLabel: gender === 'female' ? '女子球员' : '男子球员',
        skinHex: skinMeta.hex,
        hairLabel: hairMeta.label,
        hairHex: av.appearance.hairColor || '#232328',
        poseMode: av.appearance.pose || 'front_hero',
        racketCard: racketCard,
        shoesBadge: shoesBadge,
        outfitBadges: outfitBadges,
        accentGlow: accentGlow
      })
    },

    onImageError: function() {
      this.setData({ imageError: true })
    },

    onTouchStart: function(e) {
      if (!this.properties.interactive || !e.touches || !e.touches.length) return
      this._startX = e.touches[0].clientX
      this._startY = e.touches[0].clientY
      this._horizontal = false
    },

    onTouchMove: function(e) {
      if (!this.properties.interactive || !e.touches || !e.touches.length || this._startX == null) return
      var dx = e.touches[0].clientX - this._startX
      var dy = e.touches[0].clientY - this._startY
      if (!this._horizontal && Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.3) {
        this._horizontal = true
      }
      if (!this._horizontal) return
      var deg = Math.max(-14, Math.min(14, Math.round(dx * 0.14)))
      this.setData({ tiltDeg: deg })
    },

    onTouchEnd: function() {
      if (!this.properties.interactive) return
      this._startX = null
      this._startY = null
      if (this._horizontal) {
        var self = this
        setTimeout(function() { self.setData({ tiltDeg: 0 }) }, 260)
      }
      this._horizontal = false
    },

    onTapStage: function() {
      if (!this.properties.interactive) return
      var nextPose = this.data.poseMode === 'front_hero' ? 'court_ready' : 'front_hero'
      this.setData({
        poseMode: nextPose,
        tiltDeg: nextPose === 'court_ready' ? -6 : 0
      })
      this.triggerEvent('tapstage', { pose: nextPose })
    },

    onTapSlot: function(e) {
      var slot = e.currentTarget.dataset.slot || 'racket'
      this.triggerEvent('tapslot', { slot: slot })
    }
  }
})
