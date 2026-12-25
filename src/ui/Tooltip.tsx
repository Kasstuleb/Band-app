import { useEffect, useLayoutEffect, useRef, useState } from 'react'

interface Tip {
  text: string
  keys: string
  /** the control's box on screen */
  box: DOMRect
}

/** What a control has to say about itself. A browser's own slow tooltip is put away so the two never show together. */
function describe(el: Element): string {
  const t = el.getAttribute('title')
  if (t) {
    el.setAttribute('data-tip', t)
    // the title was also the control's name for screen readers when it has no other
    if (!el.getAttribute('aria-label') && !el.textContent?.trim()) el.setAttribute('aria-label', t)
    el.removeAttribute('title')
  }
  return el.getAttribute('data-tip') || el.getAttribute('aria-label') || ''
}

// Icon buttons, and anything that carries a description or a key. Cells of a grid (drum steps, piano keys) have names for
// screen readers but no hover label: one on every cell would only get in the way.
const find = (t: EventTarget | null) => (t instanceof Element ? t.closest('[title], [data-tip], [data-keys], .icon-btn[aria-label], .menu-btn[aria-label]') : null)

/**
 * Hover labels for the whole app. Rest the mouse on any control (or reach it
 * with Tab) and its name and its key, if it has one, show next to it. One host
 * serves every control: it reads the `title`, `aria-label` and `data-keys` the
 * controls already carry.
 */
export function TooltipHost() {
  const [tip, setTip] = useState<Tip | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let timer = 0
    let cur: Element | null = null
    const hide = () => {
      window.clearTimeout(timer)
      cur = null
      setTip(null)
    }
    const show = (el: Element, wait: number) => {
      const text = describe(el)
      const keys = el.getAttribute('data-keys') ?? ''
      // a button that already says the same thing in words needs no label, unless it has a key to teach
      if (!text || (!keys && text === el.textContent?.trim())) return
      timer = window.setTimeout(() => {
        if (cur === el && el.isConnected) setTip({ text, keys, box: el.getBoundingClientRect() })
      }, wait)
    }
    const over = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.buttons) return
      const el = find(e.target)
      if (el === cur) return
      hide()
      if (!el) return
      cur = el
      show(el, 380)
    }
    const focus = (e: FocusEvent) => {
      const el = find(e.target)
      if (!el || !(el as HTMLElement).matches(':focus-visible')) return
      hide()
      cur = el
      show(el, 120)
    }
    const leave = (e: PointerEvent) => {
      if (!e.relatedTarget) hide()
    }
    document.addEventListener('pointerover', over)
    document.addEventListener('pointerout', leave)
    document.addEventListener('focusin', focus)
    document.addEventListener('focusout', hide)
    document.addEventListener('pointerdown', hide, true)
    document.addEventListener('keydown', hide, true)
    document.addEventListener('wheel', hide, { capture: true, passive: true })
    window.addEventListener('blur', hide)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('pointerover', over)
      document.removeEventListener('pointerout', leave)
      document.removeEventListener('focusin', focus)
      document.removeEventListener('focusout', hide)
      document.removeEventListener('pointerdown', hide, true)
      document.removeEventListener('keydown', hide, true)
      document.removeEventListener('wheel', hide, true)
      window.removeEventListener('blur', hide)
    }
  }, [])

  // under the control, or above it when there is no room; never off the edge of the window
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !tip) return
    const w = el.offsetWidth
    const h = el.offsetHeight
    const b = tip.box
    const below = b.bottom + 8 + h < window.innerHeight
    el.style.left = Math.round(Math.min(window.innerWidth - w - 6, Math.max(6, b.left + b.width / 2 - w / 2))) + 'px'
    el.style.top = Math.round(below ? b.bottom + 8 : Math.max(6, b.top - h - 8)) + 'px'
    el.style.visibility = 'visible'
  }, [tip])

  if (!tip) return null
  return (
    <div className="tip" role="tooltip" ref={ref} style={{ visibility: 'hidden' }}>
      <span>{tip.text}</span>
      {tip.keys ? <kbd>{tip.keys}</kbd> : null}
    </div>
  )
}
