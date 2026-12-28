// what the person pointed at in a page, as the agent can find it in the code
export type PickedElement = {
  // the nearest named React component, when the page is a React app in development
  component?: string
  tag: string
  text?: string
  selector: string
}

function optional(value: unknown) {
  return typeof value === 'string' && value ? value : undefined
}

export function parsePicked(data: string): PickedElement | undefined {
  let value: unknown
  try {
    value = JSON.parse(data)
  } catch {
    return undefined
  }
  if (!value || typeof value !== 'object' || !('tmPicked' in value)) return undefined
  const picked = value.tmPicked
  if (!picked || typeof picked !== 'object') return undefined
  const { component, tag, text, selector } = picked as Record<string, unknown>
  if (typeof tag !== 'string' || typeof selector !== 'string') return undefined
  return { component: optional(component), tag, text: optional(text), selector }
}

export function describePicked({ component, tag, text, selector }: PickedElement, page: string): string {
  const element = text ? `${tag} "${text}"` : tag
  const where = `${element} at ${page.replace(/^https?:\/\//, '').replace(/\/$/, '')}, \`${selector}\``
  return component ? `\`${component}\` (${where})` : `the ${where}`
}

export const pickScript = (on: boolean) => `window.__tmPick && window.__tmPick(${on})`

// runs in the page: outlines what is under the pointer and sends the one that is clicked.
// the outline sits in a shadow root, so the page's own styles never reach it
export const PAGE_PICKER = `(function () {
  if (window.__tmPick) return
  var host, box, label, target
  function component(node) {
    var key = Object.keys(node).find(function (k) { return k.indexOf('__reactFiber$') === 0 })
    for (var fiber = key && node[key]; fiber; fiber = fiber.return) {
      var type = fiber.type
      var name = type && typeof type !== 'string' && (type.displayName || type.name || (type.render && type.render.name))
      if (name && /^[A-Z]\\w{2,}$/.test(name)) return name
    }
  }
  function step(node) {
    if (node.id) return '#' + CSS.escape(node.id)
    var own = node.classList[0] ? '.' + CSS.escape(node.classList[0]) : ''
    var same = node.parentElement ? [].filter.call(node.parentElement.children, function (n) { return n.tagName === node.tagName }) : []
    return node.tagName.toLowerCase() + own + (same.length > 1 ? ':nth-of-type(' + (same.indexOf(node) + 1) + ')' : '')
  }
  function selector(node) {
    var steps = []
    for (var n = node; n && n !== document.body && steps.length < 4; n = n.parentElement) {
      steps.unshift(step(n))
      if (n.id) break
    }
    return steps.join(' > ') || 'body'
  }
  function move(event) {
    target = event.target
    var r = target.getBoundingClientRect()
    box.style.cssText = 'position:fixed;box-sizing:border-box;border:2px solid #3b82f6;border-radius:4px;background:rgba(59,130,246,.12);left:' + (r.left - 2) + 'px;top:' + (r.top - 2) + 'px;width:' + (r.width + 4) + 'px;height:' + (r.height + 4) + 'px'
    label.textContent = component(target) || target.tagName.toLowerCase()
    label.style.cssText = 'position:fixed;font:12px/20px system-ui;color:#fff;background:#3b82f6;border-radius:4px;padding:0 6px;white-space:nowrap'
    var wide = label.offsetWidth
    label.style.left = Math.max(4, Math.min(r.left - 2, innerWidth - wide - 4)) + 'px'
    label.style.top = (r.top > 28 ? r.top - 26 : Math.min(r.bottom + 6, innerHeight - 24)) + 'px'
  }
  function swallow(event) { event.preventDefault(); event.stopImmediatePropagation() }
  function pick(event) {
    swallow(event)
    move(event)
    var text = (target.getAttribute('aria-label') || target.innerText || target.getAttribute('alt') || '').trim().replace(/\\s+/g, ' ')
    var picked = { component: component(target), tag: target.tagName.toLowerCase(), text: text.length > 60 ? text.slice(0, 59) + '\u2026' : text, selector: selector(target) }
    window.__tmPick(false)
    window.oneWebView.postMessage(JSON.stringify({ tmPicked: picked }))
  }
  window.__tmPick = function (on) {
    var change = on ? 'addEventListener' : 'removeEventListener'
    window[change]('pointermove', move, true)
    window[change]('click', pick, true)
    ;['pointerdown', 'pointerup', 'mousedown', 'mouseup'].forEach(function (type) { window[change](type, swallow, true) })
    if (host) host.remove()
    host = undefined
    if (!on) return
    host = document.createElement('div')
    host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none'
    var root = host.attachShadow({ mode: 'closed' })
    box = root.appendChild(document.createElement('div'))
    label = root.appendChild(document.createElement('div'))
    document.documentElement.appendChild(host)
  }
})()`
