import { useState, useEffect, useRef, useMemo } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkBreaks from 'remark-breaks'
import rehypeRaw from 'rehype-raw'
import MermaidDiagram from './MermaidDiagram'
import CodeMirror from '@uiw/react-codemirror'
import { markdown } from '@codemirror/lang-markdown'
import { EditorView, keymap } from '@codemirror/view'
import { Prec } from '@codemirror/state'
import { syntaxHighlighting } from '@codemirror/language'
import { oneDarkHighlightStyle } from '@codemirror/theme-one-dark'

const API = '/itoco/api'

const folderParam = (f) => `?folder=${encodeURIComponent(f)}`
const folderName = (f) => f.replace(/\\/g, '/').split('/').filter(Boolean).pop() || f

const mdComponents = {
  code({ className, children }) {
    const lang = /language-(\w+)/.exec(className || '')?.[1]
    if (lang === 'mermaid') return <MermaidDiagram code={String(children).trim()} />
    return <code className={className}>{children}</code>
  }
}

export default function App() {
  const [folders, setFolders] = useState([])
  const [activeFolder, setActiveFolder] = useState('')
  const [files, setFiles] = useState([])
  const [selectedFile, setSelectedFile] = useState(null)
  const [editorInitValue, setEditorInitValue] = useState('')
  const [previewContent, setPreviewContent] = useState('')
  const [isDirty, setIsDirty] = useState(false)
  const [showFolderManager, setShowFolderManager] = useState(false)
  const [showNewFile, setShowNewFile] = useState(false)
  const [newFilename, setNewFilename] = useState('')
  const [addFolderInput, setAddFolderInput] = useState('')
  const [addFolderError, setAddFolderError] = useState('')
  const [folderNavOpen, setFolderNavOpen] = useState(true)
  const [sidebarOpen, setSidebarOpen] = useState(true)

  const currentContentRef = useRef('')
  const saveTimerRef = useRef(null)
  const selectedFileRef = useRef(null)
  const activeFolderRef = useRef('')
  const editorViewRef = useRef(null)
  const previewRef = useRef(null)
  const setIsDirtyRef = useRef(setIsDirty)
  setIsDirtyRef.current = setIsDirty
  const tabRunRef = useRef(null)
  const tabShiftRef = useRef(null)

  useEffect(() => { selectedFileRef.current = selectedFile }, [selectedFile])
  useEffect(() => { activeFolderRef.current = activeFolder }, [activeFolder])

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
  const doSave = (folder, file, content) =>
    fetch(`${API}/files/${encodeURIComponent(file)}${folderParam(folder)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content }),
    }).then(() => setIsDirtyRef.current(false))

  const scheduleSave = (folder, file, content) => {
    clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(() => { if (folder && file) doSave(folder, file, content) }, 800)
  }

  const flushSave = async () => {
    clearTimeout(saveTimerRef.current)
    if (activeFolderRef.current && selectedFileRef.current && isDirty)
      await doSave(activeFolderRef.current, selectedFileRef.current, currentContentRef.current)
  }

  // ── CodeMirror 変更ハンドラ ────────────────────
  const handleCmChange = (value) => {
    currentContentRef.current = value
    setPreviewContent(value)
    setIsDirty(true)
    scheduleSave(activeFolderRef.current, selectedFileRef.current, value)
  }

  // ── CodeMirror 拡張 ────────────────────────────
  const extensions = useMemo(() => {
    const customKeymap = keymap.of([
      {
        key: 'Mod-s',
        run: () => {
          clearTimeout(saveTimerRef.current)
          const folder = activeFolderRef.current
          const file = selectedFileRef.current
          if (folder && file) doSave(folder, file, currentContentRef.current)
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
              const res = await fetch(`${API}/images${folderParam(activeFolderRef.current)}`, {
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

    return [markdown(), syntaxHighlighting(oneDarkHighlightStyle), EditorView.lineWrapping, Prec.highest(customKeymap), imagePaste]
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

  const handleOpenPreview = () => {
    const content = previewRef.current?.innerHTML
    if (!content) return
    const win = window.open('', '_blank')
    win.document.write(`<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<title>${selectedFile ? selectedFile.replace(/\.md$/, '') : 'プレビュー'}</title>
<style>
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Segoe UI', sans-serif; color: #24292f; padding: 40px; max-width: 860px; margin: 0 auto; line-height: 1.8; font-size: .95rem; }
  .print-bar { display: flex; justify-content: flex-end; gap: 10px; margin-bottom: 32px; }
  .print-bar button { padding: 8px 20px; border-radius: 8px; border: 1px solid #d0d0d0; background: #f5f5f5; cursor: pointer; font-size: .88rem; }
  .print-bar button:hover { background: #e8e8e8; }
  .print-bar button.primary { background: #444; color: #fff; border-color: #444; font-weight: bold; }
  .print-bar button.primary:hover { background: #222; }
  @media print { .print-bar { display: none; } }
  h1,h2,h3,h4,h5,h6 { margin: 1.4em 0 .5em; line-height: 1.3; }
  h1 { font-size: 1.9em; border-bottom: 2px solid #eaecef; padding-bottom: .3em; margin-top: 0; }
  h2 { font-size: 1.45em; border-bottom: 1px solid #eaecef; padding-bottom: .2em; }
  h3 { font-size: 1.2em; }
  p { margin: .7em 0; }
  a { color: #0969da; }
  strong { color: #1a1a1a; }
  code { background: #f6f8fa; border: 1px solid #e1e4e8; border-radius: 4px; padding: .15em .4em; font-family: 'Consolas','Courier New',monospace; font-size: .85em; color: #d63200; }
  pre { background: #f6f8fa; border: 1px solid #e1e4e8; border-radius: 8px; padding: 16px 20px; overflow-x: auto; margin: .9em 0; }
  pre code { background: none; border: none; color: #24292f; padding: 0; font-size: .88em; }
  ul,ol { padding-left: 1.8em; margin: .5em 0; }
  li { margin: .25em 0; }
  blockquote { border-left: 4px solid #d0d7de; padding: .4em 1em; color: #57606a; margin: .9em 0; background: #f6f8fa; border-radius: 0 6px 6px 0; }
  blockquote p { margin: 0; }
  table { border-collapse: collapse; width: 100%; margin: .9em 0; }
  th,td { border: 1px solid #d0d7de; padding: 7px 14px; text-align: left; }
  th { background: #f6f8fa; font-weight: 600; }
  tr:nth-child(even) td { background: #f6f8fa; }
  hr { border: none; border-top: 2px solid #eaecef; margin: 1.5em 0; }
  img { max-width: 100%; border-radius: 6px; }
  svg { max-width: 100%; height: auto; }
</style>
</head>
<body>
<div class="print-bar">
  <button onclick="window.close()">閉じる</button>
  <button class="primary" onclick="window.print()">🖨 PDF出力</button>
</div>
${content}
</body></html>`)
    win.document.close()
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
    const list = data.folders || []
    setFolders(list)
    if (list.length > 0) {
      setActiveFolder(list[0])
      activeFolderRef.current = list[0]
      fetchFiles(list[0])
    } else {
      setShowFolderManager(true)
    }
  }

  const fetchFiles = async (folder) => {
    if (!folder) return setFiles([])
    const res = await fetch(`${API}/files${folderParam(folder)}`)
    if (res.ok) setFiles(await res.json())
    else setFiles([])
  }

  const switchFolder = async (folder) => {
    await flushSave()
    setActiveFolder(folder)
    activeFolderRef.current = folder
    setSelectedFile(null)
    selectedFileRef.current = null
    setPreviewContent('')
    currentContentRef.current = ''
    setEditorInitValue('')
    setIsDirty(false)
    setShowNewFile(false)
    const res = await fetch(`${API}/files${folderParam(folder)}`)
    if (!res.ok) return setFiles([])
    const list = await res.json()
    setFiles(list)
    if (list.length > 0) openFile(list[0])
  }

  const openFile = async (filename) => {
    await flushSave()
    const folder = activeFolderRef.current
    const res = await fetch(`${API}/files/${encodeURIComponent(filename)}${folderParam(folder)}`)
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
    const folder = activeFolderRef.current
    const res = await fetch(`${API}/files${folderParam(folder)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: name }),
    })
    if (res.ok) {
      const data = await res.json()
      setNewFilename('')
      setShowNewFile(false)
      await fetchFiles(folder)
      openFile(data.filename)
    } else {
      const err = await res.json()
      alert(err.error)
    }
  }

  const deleteFile = async (filename) => {
    if (!confirm(`「${filename}」を削除しますか？`)) return
    const folder = activeFolderRef.current
    await fetch(`${API}/files/${encodeURIComponent(filename)}${folderParam(folder)}`, { method: 'DELETE' })
    if (selectedFile === filename) {
      setSelectedFile(null)
      setPreviewContent('')
      currentContentRef.current = ''
      setIsDirty(false)
    }
    fetchFiles(folder)
  }

  const openFolderDialog = async () => {
    try {
      const res = await fetch(`${API}/dialog/folder`)
      const data = await res.json()
      if (data.path) setAddFolderInput(data.path)
    } catch {
      setAddFolderError('ダイアログを開けませんでした')
    }
  }

  const addFolder = async () => {
    setAddFolderError('')
    const folder = addFolderInput.trim()
    if (!folder) return
    try {
      const res = await fetch(`${API}/settings/folders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder }),
      })
      const data = await res.json()
      if (res.ok) {
        setFolders(data.folders)
        setAddFolderInput('')
        if (!activeFolder) {
          setActiveFolder(data.folders[0])
          activeFolderRef.current = data.folders[0]
          fetchFiles(data.folders[0])
        }
      } else {
        setAddFolderError(data.error || 'エラーが発生しました')
      }
    } catch {
      setAddFolderError('サーバーに接続できません')
    }
  }

  const removeFolder = async (folder) => {
    const res = await fetch(`${API}/settings/folders/remove`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folder }),
    })
    if (res.ok) {
      const data = await res.json()
      setFolders(data.folders)
      if (activeFolder === folder) {
        const next = data.folders[0] || ''
        setActiveFolder(next)
        activeFolderRef.current = next
        setSelectedFile(null)
        setPreviewContent('')
        currentContentRef.current = ''
        setIsDirty(false)
        fetchFiles(next)
      }
    }
  }

  useEffect(() => { fetchSettings() }, [])

  // ── JSX ──────────────────────────────────────
  return (
    <div className="app">
      <div className="layout">
        {/* ── フォルダナビ ── */}
        <nav className={`folder-nav${folderNavOpen ? '' : ' collapsed'}`}>
          <div className="folder-nav-header">
            {folderNavOpen && <span className="folder-nav-title">フォルダ</span>}
            {folderNavOpen && <button className="btn-icon" title="フォルダを追加"
              onClick={() => { setAddFolderInput(''); setAddFolderError(''); setShowFolderManager(true) }}>＋</button>}
            <button className="btn-collapse btn-collapse-dark" title={folderNavOpen ? '折りたたむ' : '展開する'}
              onClick={() => setFolderNavOpen(v => !v)}>
              {folderNavOpen ? '‹' : '›'}
            </button>
          </div>
          {folderNavOpen && <>
            <ul className="folder-list">
              {folders.map(f => (
                <li key={f}
                  className={`folder-item ${f === activeFolder ? 'active' : ''}`}
                  title={f}
                  onClick={() => switchFolder(f)}
                >
                  <span className="folder-icon">📁</span>
                  <span className="folder-label">{folderName(f)}</span>
                  <button className="btn-del-folder" onClick={e => { e.stopPropagation(); removeFolder(f) }}>✕</button>
                </li>
              ))}
              {folders.length === 0 && (
                <li className="folder-empty">フォルダを追加してください</li>
              )}
            </ul>
            <button className="btn-folder-manage" onClick={() => { setAddFolderInput(''); setAddFolderError(''); setShowFolderManager(true) }}>
              ⚙ フォルダ管理
            </button>
          </>}
        </nav>

        {/* ── ファイルサイドバー ── */}
        <aside className={`sidebar${sidebarOpen ? '' : ' collapsed'}`}>
          <div className="sidebar-header">
            {sidebarOpen && <span className="sidebar-title">ファイル</span>}
            {sidebarOpen && <button className="btn-icon" onClick={() => setShowNewFile(v => !v)} title="新規作成" disabled={!activeFolder}>＋</button>}
            <button className="btn-collapse btn-collapse-light" title={sidebarOpen ? '折りたたむ' : '展開する'}
              onClick={() => { setSidebarOpen(v => !v); setShowNewFile(false) }}>
              {sidebarOpen ? '‹' : '›'}
            </button>
          </div>

          {sidebarOpen && showNewFile && (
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

          {sidebarOpen && <ul className="file-list">
            {files.map(f => (
              <li key={f} className={`file-item ${f === selectedFile ? 'active' : ''}`} onClick={() => openFile(f)}>
                <span className="file-name">{f.replace(/\.md$/, '')}</span>
                <button className="btn-del-file" onClick={e => { e.stopPropagation(); deleteFile(f) }}>✕</button>
              </li>
            ))}
            {files.length === 0 && (
              <li className="file-empty">
                {activeFolder ? '.mdファイルがありません' : 'フォルダを選択してください'}
              </li>
            )}
          </ul>}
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
            key={`${activeFolder}__${selectedFile ?? '__empty__'}`}
            value={editorInitValue}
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
          <div className="pane-header">
            <span>プレビュー</span>
            {selectedFile && <button className="btn-open-preview" onClick={handleOpenPreview} title="別タブで開く / PDF出力">↗ PDF</button>}
          </div>
          <div className="preview" ref={previewRef}>
            <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks]} rehypePlugins={[rehypeRaw]} components={mdComponents}>
              {previewContent}
            </ReactMarkdown>
          </div>
        </div>
      </div>

      {showFolderManager && (
        <div className="modal-overlay" onClick={() => setShowFolderManager(false)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <h2 className="modal-title">フォルダ管理</h2>

            {folders.length > 0 && (
              <ul className="folder-manager-list">
                {folders.map(f => (
                  <li key={f} className="folder-manager-item">
                    <span className="folder-manager-path" title={f}>{f}</span>
                    <button className="btn-remove-folder" onClick={() => removeFolder(f)}>✕</button>
                  </li>
                ))}
              </ul>
            )}

            <div className="modal-field" style={{ marginTop: folders.length > 0 ? 20 : 0 }}>
              <label>フォルダパスを追加</label>
              <div className="folder-input-row">
                <input
                  autoFocus
                  type="text"
                  value={addFolderInput}
                  onChange={e => setAddFolderInput(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') addFolder()
                    if (e.key === 'Escape') setShowFolderManager(false)
                  }}
                  placeholder="例: C:\Users\naeka\Documents\notes"
                />
                <button className="btn-browse" onClick={openFolderDialog} title="フォルダを参照">📂</button>
              </div>
              {addFolderError && <span className="error">{addFolderError}</span>}
            </div>
            <div className="modal-actions">
              <button onClick={() => setShowFolderManager(false)}>閉じる</button>
              <button className="btn-primary" onClick={addFolder}>追加</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}