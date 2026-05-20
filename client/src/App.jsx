import { useState, useEffect, useRef, useMemo } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeRaw from 'rehype-raw'
import MermaidDiagram from './MermaidDiagram'
import CodeMirror from '@uiw/react-codemirror'
import { markdown } from '@codemirror/lang-markdown'
import { oneDark } from '@codemirror/theme-one-dark'
import { EditorView, keymap } from '@codemirror/view'
import { Prec } from '@codemirror/state'

const API = '/itoco/api'

const mdComponents = {
  code({ className, children }) {
    const lang = /language-(\w+)/.exec(className || '')?.[1]
    if (lang === 'mermaid') return <MermaidDiagram code={String(children).trim()} />
    return <code className={className}>{children}</code>
  }
}

export default function App() {
  const [folder, setFolder] = useState('')
  const [folderInput, setFolderInput] = useState('')
  const [files, setFiles] = useState([])
  const [selectedFile, setSelectedFile] = useState(null)
  const [editorInitValue, setEditorInitValue] = useState('')
  const [previewContent, setPreviewContent] = useState('')
  const [isDirty, setIsDirty] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [showNewFile, setShowNewFile] = useState(false)
  const [newFilename, setNewFilename] = useState('')
  const [settingsError, setSettingsError] = useState('')

  const currentContentRef = useRef('')
  const saveTimerRef = useRef(null)
  const selectedFileRef = useRef(null)
  const editorViewRef = useRef(null)
  // stable refs to avoid stale closures in useMemo extensions
  const setIsDirtyRef = useRef(setIsDirty)
  setIsDirtyRef.current = setIsDirty
  const tabRunRef = useRef(null)
  const tabShiftRef = useRef(null)

  useEffect(() => { selectedFileRef.current = selectedFile }, [selectedFile])

  tabRunRef.current = (view) => {
    const { state } = view
    const { from } = state.selection.main
    const line = state.doc.lineAt(from)
    const orderedMatch = line.text.match(/^([ \t]*)(\d+)\. (.*)/)
    if (orderedMatch) {
      const [fullMatch, existingIndent, , rest] = orderedMatch
      const newLine = existingIndent + '   1. ' + rest
      const newCursor = line.from + existingIndent.length + 6 + Math.max(0, from - (line.from + fullMatch.length))
      view.dispatch({ changes: { from: line.from, to: line.from + line.text.length, insert: newLine }, selection: { anchor: newCursor } })
      return true
    }
    if (!/^[ \t]*([-*+] |> )/.test(line.text)) return false
    view.dispatch({ changes: { from: line.from, to: line.from, insert: '  ' }, selection: { anchor: from + 2 } })
    return true
  }

  tabShiftRef.current = (view) => {
    const { state } = view
    const { from } = state.selection.main
    const line = state.doc.lineAt(from)
    if (/^   [ \t]*\d+\. /.test(line.text)) {
      view.dispatch({ changes: { from: line.from, to: line.from + 3, insert: '' }, selection: { anchor: Math.max(line.from, from - 3) } })
      return true
    }
    if (/^  [ \t]*([-*+] |> )/.test(line.text)) {
      view.dispatch({ changes: { from: line.from, to: line.from + 2, insert: '' }, selection: { anchor: Math.max(line.from, from - 2) } })
      return true
    }
    return false
  }

  // ── 保存 ──────────────────────────────────────
  const doSave = (file, content) =>
    fetch(`${API}/files/${encodeURIComponent(file)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content }),
    }).then(() => setIsDirtyRef.current(false))

  const scheduleSave = (file, content) => {
    clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(() => { if (file) doSave(file, content) }, 800)
  }

  const flushSave = async () => {
    clearTimeout(saveTimerRef.current)
    if (selectedFileRef.current && isDirty)
      await doSave(selectedFileRef.current, currentContentRef.current)
  }

  // ── CodeMirror 変更ハンドラ ────────────────────
  const handleCmChange = (value) => {
    currentContentRef.current = value
    setPreviewContent(value)
    setIsDirty(true)
    scheduleSave(selectedFileRef.current, value)
  }

  // ── CodeMirror 拡張 ────────────────────────────
  const extensions = useMemo(() => {
    const customKeymap = keymap.of([
      {
        key: 'Mod-s',
        run: () => {
          clearTimeout(saveTimerRef.current)
          const file = selectedFileRef.current
          if (file) doSave(file, currentContentRef.current)
          return true
        }
      },
      {
        key: 'Enter',
        run: (view) => {
          const { state } = view
          const { from } = state.selection.main
          const line = state.doc.lineAt(from)
          const lineText = line.text.substring(0, from - line.from)

          const bulletMatch  = lineText.match(/^([ \t]*[-*+] )/)
          const orderedMatch = lineText.match(/^([ \t]*)(\d+)\. /)
          const quoteMatch   = lineText.match(/^([ \t]*> ?)/)

          let prefix = null, isEmpty = false, nextPrefix = null
          if (bulletMatch) {
            prefix = bulletMatch[1]; isEmpty = lineText === prefix; nextPrefix = prefix
          } else if (orderedMatch) {
            const indent = orderedMatch[1]
            prefix = orderedMatch[0]; isEmpty = lineText === prefix
            nextPrefix = indent + (parseInt(orderedMatch[2]) + 1) + '. '
          } else if (quoteMatch) {
            prefix = quoteMatch[1]; isEmpty = lineText === prefix; nextPrefix = prefix
          }

          if (!prefix) return false
          if (isEmpty) {
            view.dispatch({ changes: { from: line.from, to: from, insert: '' }, selection: { anchor: line.from } })
          } else {
            view.dispatch({ changes: { from, to: from, insert: '\n' + nextPrefix }, selection: { anchor: from + 1 + nextPrefix.length } })
          }
          return true
        }
      },
      {
        key: 'Tab',
        run: (view) => tabRunRef.current(view),
        shift: (view) => tabShiftRef.current(view),
      }
    ])

    const imagePaste = EditorView.domEventHandlers({
      paste(event, view) {
        const items = event.clipboardData?.items
        if (!items) return false
        for (const item of items) {
          if (item.type.startsWith('image/')) {
            event.preventDefault()
            const ext = item.type === 'image/jpeg' ? 'jpg' : item.type.split('/')[1]
            const reader = new FileReader()
            reader.onload = async (ev) => {
              const base64 = ev.target.result.split(',')[1]
              const res = await fetch(`${API}/images`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ data: base64, ext }),
              })
              if (res.ok) {
                const { path: imgPath } = await res.json()
                const { from } = view.state.selection.main
                view.dispatch({ changes: { from, to: from, insert: `![image](${imgPath})` } })
              }
            }
            reader.readAsDataURL(item.getAsFile())
            return true
          }
        }
        return false
      }
    })

    return [markdown(), EditorView.lineWrapping, Prec.highest(customKeymap), imagePaste]
  }, [])

  // ── ツールバーアクション ──────────────────────
  const dispatch = (spec) => {
    const view = editorViewRef.current
    if (!view) return
    view.dispatch(spec)
    view.focus()
  }

  const applyInline = (prefix, suffix) => {
    const view = editorViewRef.current
    if (!view) return
    const { from, to } = view.state.selection.main
    const selected = view.state.sliceDoc(from, to)
    dispatch({ changes: { from, to, insert: prefix + selected + suffix }, selection: { anchor: from + prefix.length, head: from + prefix.length + selected.length } })
  }

  const applyLinePrefix = (prefix) => {
    const view = editorViewRef.current
    if (!view) return
    const { from } = view.state.selection.main
    const lineStart = view.state.doc.lineAt(from).from
    dispatch({ changes: { from: lineStart, to: lineStart, insert: prefix }, selection: { anchor: from + prefix.length } })
  }

  const applyLink = () => {
    const view = editorViewRef.current
    if (!view) return
    const { from, to } = view.state.selection.main
    const selected = view.state.sliceDoc(from, to)
    const urlStart = from + selected.length + 3
    dispatch({ changes: { from, to, insert: `[${selected}](url)` }, selection: { anchor: urlStart, head: urlStart + 3 } })
  }

  const applyCodeBlock = () => {
    const view = editorViewRef.current
    if (!view) return
    const { from, to } = view.state.selection.main
    const selected = view.state.sliceDoc(from, to)
    dispatch({ changes: { from, to, insert: '```\n' + selected + '\n```' }, selection: { anchor: from + 4, head: from + 4 + selected.length } })
  }

  const applyTable = () => {
    const view = editorViewRef.current
    if (!view) return
    const { from } = view.state.selection.main
    const tpl = '| 列1 | 列2 | 列3 |\n| --- | --- | --- |\n| セル | セル | セル |\n'
    dispatch({ changes: { from, to: from, insert: tpl }, selection: { anchor: from + 2, head: from + 4 } })
  }

  const toolbarItems = [
    { label: 'B',   title: '太字',           style: { fontWeight: 'bold' },             action: () => applyInline('**', '**') },
    { label: 'I',   title: '斜体',           style: { fontStyle: 'italic' },            action: () => applyInline('*', '*') },
    { label: 'S',   title: '打消し線',       style: { textDecoration: 'line-through' }, action: () => applyInline('~~', '~~') },
    { label: 'U',   title: '下線',           style: { textDecoration: 'underline' },    action: () => applyInline('<u>', '</u>') },
    { label: '<>',  title: 'インラインコード', style: { fontFamily: 'monospace' },       action: () => applyInline('`', '`') },
    { label: '{ }', title: 'コードブロック', style: { fontFamily: 'monospace' },        action: applyCodeBlock },
    null,
    { label: 'H',   title: '見出し',         action: () => applyLinePrefix('## ') },
    { label: '•',   title: '箇条書き',       action: () => applyLinePrefix('- ') },
    { label: '1.',  title: '番号リスト',     action: () => applyLinePrefix('1. ') },
    { label: '❝',   title: '引用',           action: () => applyLinePrefix('> ') },
    { label: '⊞',   title: '表',             action: applyTable },
    null,
    { label: '🔗',  title: 'リンク',         action: applyLink },
  ]

  // ── API ───────────────────────────────────────
  const fetchSettings = async () => {
    const res = await fetch(`${API}/settings`)
    const data = await res.json()
    setFolder(data.folder || '')
    setFolderInput(data.folder || '')
    if (!data.folder) setShowSettings(true)
  }

  const fetchFiles = async () => {
    const res = await fetch(`${API}/files`)
    if (res.ok) setFiles(await res.json())
  }

  const openFile = async (filename) => {
    await flushSave()
    const res = await fetch(`${API}/files/${encodeURIComponent(filename)}`)
    const data = await res.json()
    currentContentRef.current = data.content
    setEditorInitValue(data.content)
    setPreviewContent(data.content)
    setSelectedFile(filename)
    setIsDirty(false)
  }

  const createFile = async () => {
    const name = newFilename.trim()
    if (!name) return
    const res = await fetch(`${API}/files`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: name }),
    })
    if (res.ok) {
      const data = await res.json()
      setNewFilename('')
      setShowNewFile(false)
      await fetchFiles()
      openFile(data.filename)
    } else {
      const err = await res.json()
      alert(err.error)
    }
  }

  const deleteFile = async (filename) => {
    if (!confirm(`「${filename}」を削除しますか？`)) return
    await fetch(`${API}/files/${encodeURIComponent(filename)}`, { method: 'DELETE' })
    if (selectedFile === filename) {
      setSelectedFile(null)
      setPreviewContent('')
      currentContentRef.current = ''
      setIsDirty(false)
    }
    fetchFiles()
  }

  const saveSettings = async () => {
    setSettingsError('')
    const res = await fetch(`${API}/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folder: folderInput }),
    })
    if (res.ok) {
      const data = await res.json()
      setFolder(data.folder)
      setShowSettings(false)
      setSelectedFile(null)
      setPreviewContent('')
      currentContentRef.current = ''
      setIsDirty(false)
      fetchFiles()
    } else {
      const err = await res.json()
      setSettingsError(err.error)
    }
  }

  useEffect(() => { fetchSettings(); fetchFiles() }, [])

  // ── JSX ──────────────────────────────────────
  return (
    <div className="app">
      <header className="header">
        <span className="app-title">Markdown Editor</span>
        <span className="folder-path">{folder || 'フォルダ未設定'}</span>
        <button className="btn-settings" onClick={() => { setFolderInput(folder); setSettingsError(''); setShowSettings(true) }}>
          ⚙ 設定
        </button>
      </header>

      <div className="layout">
        <aside className="sidebar">
          <div className="sidebar-header">
            <span className="sidebar-title">ファイル</span>
            <button className="btn-icon" onClick={() => setShowNewFile(v => !v)} title="新規作成">＋</button>
          </div>

          {showNewFile && (
            <div className="new-file-row">
              <input
                autoFocus
                value={newFilename}
                onChange={e => setNewFilename(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') createFile()
                  if (e.key === 'Escape') { setShowNewFile(false); setNewFilename('') }
                }}
                placeholder="ファイル名.md"
              />
              <button onClick={createFile}>作成</button>
            </div>
          )}

          <ul className="file-list">
            {files.map(f => (
              <li key={f} className={`file-item ${f === selectedFile ? 'active' : ''}`} onClick={() => openFile(f)}>
                <span className="file-name">{f.replace(/\.md$/, '')}</span>
                <button className="btn-del-file" onClick={e => { e.stopPropagation(); deleteFile(f) }}>✕</button>
              </li>
            ))}
            {files.length === 0 && (
              <li className="file-empty">
                {folder ? '.mdファイルがありません' : 'フォルダを設定してください'}
              </li>
            )}
          </ul>
        </aside>

        <div className="editor-pane">
          <div className="pane-header">
            <span>{selectedFile || ''}</span>
            {selectedFile && (
              <span className={`save-status ${isDirty ? 'dirty' : ''}`}>
                {isDirty ? '未保存' : '保存済み'}
              </span>
            )}
          </div>

          {selectedFile && (
            <div className="editor-toolbar">
              {toolbarItems.map((item, i) =>
                item === null
                  ? <span key={i} className="tool-sep" />
                  : <button key={i} className="tool-btn" title={item.title} style={item.style}
                      onMouseDown={e => e.preventDefault()} onClick={item.action}>
                      {item.label}
                    </button>
              )}
            </div>
          )}

          <CodeMirror
            key={selectedFile ?? '__empty__'}
            value={editorInitValue}
            theme={oneDark}
            extensions={extensions}
            indentWithTab={false}
            onChange={handleCmChange}
            onCreateEditor={(view) => { editorViewRef.current = view }}
            editable={!!selectedFile}
            placeholder="ファイルを選択してください"
            style={{ flex: 1, overflow: 'hidden' }}
            height="100%"
            basicSetup={{
              lineNumbers: false,
              foldGutter: false,
              dropCursor: false,
              highlightActiveLine: true,
              highlightSelectionMatches: true,
            }}
          />
        </div>

        <div className="preview-pane">
          <div className="pane-header">プレビュー</div>
          <div className="preview">
            <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeRaw]} components={mdComponents}>
              {previewContent}
            </ReactMarkdown>
          </div>
        </div>
      </div>

      {showSettings && (
        <div className="modal-overlay" onClick={() => setShowSettings(false)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <h2 className="modal-title">設定</h2>
            <div className="modal-field">
              <label>Markdownファイルのフォルダパス</label>
              <input
                autoFocus
                type="text"
                value={folderInput}
                onChange={e => setFolderInput(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') saveSettings()
                  if (e.key === 'Escape') setShowSettings(false)
                }}
                placeholder="例: C:\Users\naeka\Documents\notes"
              />
              {settingsError && <span className="error">{settingsError}</span>}
            </div>
            <div className="modal-actions">
              <button onClick={() => setShowSettings(false)}>キャンセル</button>
              <button className="btn-primary" onClick={saveSettings}>保存</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}