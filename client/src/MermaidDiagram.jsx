import { useEffect, useRef } from 'react'
import mermaid from 'mermaid'

mermaid.initialize({ startOnLoad: false, theme: 'default' })

export default function MermaidDiagram({ code }) {
  const ref = useRef(null)

  useEffect(() => {
    if (!ref.current || !code) return
    const id = 'mermaid-' + Math.random().toString(36).slice(2)
    mermaid.render(id, code)
      .then(({ svg }) => {
        if (ref.current) ref.current.innerHTML = svg
      })
      .catch(err => {
        if (ref.current)
          ref.current.innerHTML = `<pre style="color:#e74c3c;font-size:.8rem">${err.message}</pre>`
      })
  }, [code])

  return <div ref={ref} className="mermaid-diagram" />
}