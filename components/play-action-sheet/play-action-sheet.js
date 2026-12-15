// 「开始打球」底部操作弹窗：显隐动画 + 遮罩关闭 + 底部安全区适配
// show=true  → 先渲染再下一帧切换 visible，触发入场过渡
// show=false → 先退出过渡，动画结束后再卸载节点
Component({
  options: { addGlobalClass: true },
  properties: {
    show: { type: Boolean, value: false }
  },
  data: {
    rendered: false,
    visible: false
  },
  observers: {
    show: function(show) {
      this._applyShow(show)
    }
  },
  lifetimes: {
    detached: function() {
      if (this._hideTimer) clearTimeout(this._hideTimer)
    }
  },
  methods: {
    _applyShow: function(show) {
      var self = this
      if (this._hideTimer) { clearTimeout(this._hideTimer); this._hideTimer = null }
      if (show) {
        this.setData({ rendered: true })
        setTimeout(function() {
          if (self.properties.show) self.setData({ visible: true })
        }, 16)
        return
      }
      if (!this.data.rendered) return
      this.setData({ visible: false })
      this._hideTimer = setTimeout(function() {
        self._hideTimer = null
        if (!self.properties.show) self.setData({ rendered: false })
      }, 300)
    },
    onMaskTap: function() {
      if (this.properties.show) this.triggerEvent('close')
    },
    noop: function() {},
    onSelect: function(e) {
      var action = e.currentTarget.dataset.action
      if (!action) return
      this.triggerEvent('select', { action: action })
    }
  }
})
