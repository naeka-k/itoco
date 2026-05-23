const express = require('express');
const fs = require('fs');
const path = require('path');
const cors = require('cors');
const { execFile } = require('child_process');

const app = express();
const PORT = 3001;
const CONFIG_FILE = path.join(__dirname, 'config.json');

app.use(cors());
app.use(express.json({ limit: '20mb' }));

function loadConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8'));
    if (Array.isArray(raw.folders)) return raw;
    if (raw.folder) return { folders: [raw.folder] };
    return { folders: [] };
  } catch {
    return { folders: [] };
  }
}

function saveConfig(config) {
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));
}

function safePath(folder, filename) {
  const resolved = path.resolve(folder, filename);
  if (!resolved.startsWith(path.resolve(folder) + path.sep) &&
      resolved !== path.resolve(folder)) return null;
  return resolved;
}

function validateFolder(folder) {
  if (!folder) return 'フォルダパスを入力してください';
  if (!fs.existsSync(folder)) return 'フォルダが見つかりません';
  if (!fs.statSync(folder).isDirectory()) return 'フォルダを指定してください';
  return null;
}

// ── Folder picker dialog ──────────────────────
app.get('/itoco/api/dialog/folder', (req, res) => {
  const script = `
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    [System.Reflection.Assembly]::LoadWithPartialName('System.Windows.Forms') | Out-Null
    $d = New-Object System.Windows.Forms.FolderBrowserDialog
    $d.Description = 'フォルダを選択してください'
    if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
      Write-Output $d.SelectedPath
    }
  `
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  execFile('powershell', ['-NoProfile', '-EncodedCommand', encoded], { encoding: 'utf8' }, (err, stdout) => {
    if (err) return res.status(500).json({ error: 'ダイアログを開けませんでした' })
    const selected = stdout.trim()
    if (!selected) return res.json({ cancelled: true })
    res.json({ path: selected })
  })
})

// ── Settings ──────────────────────────────────
app.get('/itoco/api/settings', (req, res) => {
  res.json(loadConfig());
});

app.post('/itoco/api/settings/folders', (req, res) => {
  const { folder } = req.body;
  const err = validateFolder(folder);
  if (err) return res.status(400).json({ error: err });
  const config = loadConfig();
  if (!config.folders.includes(folder)) {
    config.folders.push(folder);
    saveConfig(config);
  }
  res.json(config);
});

app.post('/itoco/api/settings/folders/remove', (req, res) => {
  const { folder } = req.body;
  const config = loadConfig();
  config.folders = config.folders.filter(f => f !== folder);
  saveConfig(config);
  res.json(config);
});

// ── Files ─────────────────────────────────────
app.get('/itoco/api/files', (req, res) => {
  const folder = req.query.folder;
  if (!folder) return res.json([]);
  try {
    const files = fs.readdirSync(folder)
      .filter(f => f.endsWith('.md'))
      .sort((a, b) => a.localeCompare(b, 'ja'));
    res.json(files);
  } catch {
    res.status(500).json({ error: 'フォルダの読み込みに失敗しました' });
  }
});

app.get('/itoco/api/files/:filename', (req, res) => {
  const folder = req.query.folder;
  if (!folder) return res.status(400).json({ error: 'フォルダ未設定' });
  const filePath = safePath(folder, req.params.filename);
  if (!filePath) return res.status(403).json({ error: 'Forbidden' });
  try {
    const content = fs.readFileSync(filePath, 'utf-8');
    res.json({ content });
  } catch {
    res.status(404).json({ error: 'ファイルが見つかりません' });
  }
});

app.put('/itoco/api/files/:filename', (req, res) => {
  const folder = req.query.folder;
  if (!folder) return res.status(400).json({ error: 'フォルダ未設定' });
  const filePath = safePath(folder, req.params.filename);
  if (!filePath) return res.status(403).json({ error: 'Forbidden' });
  try {
    fs.writeFileSync(filePath, req.body.content ?? '', 'utf-8');
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: '保存に失敗しました' });
  }
});

app.post('/itoco/api/files', (req, res) => {
  const folder = req.query.folder;
  if (!folder) return res.status(400).json({ error: 'フォルダ未設定' });
  const raw = (req.body.filename || '').trim();
  if (!raw) return res.status(400).json({ error: 'ファイル名を入力してください' });
  const filename = raw.endsWith('.md') ? raw : raw + '.md';
  const filePath = safePath(folder, filename);
  if (!filePath) return res.status(403).json({ error: 'Forbidden' });
  if (fs.existsSync(filePath)) return res.status(409).json({ error: '同名のファイルが既に存在します' });
  try {
    fs.writeFileSync(filePath, '', 'utf-8');
    res.status(201).json({ filename });
  } catch {
    res.status(500).json({ error: 'ファイルの作成に失敗しました' });
  }
});

app.delete('/itoco/api/files/:filename', (req, res) => {
  const folder = req.query.folder;
  if (!folder) return res.status(400).json({ error: 'フォルダ未設定' });
  const filePath = safePath(folder, req.params.filename);
  if (!filePath) return res.status(403).json({ error: 'Forbidden' });
  try {
    fs.unlinkSync(filePath);
    res.status(204).send();
  } catch {
    res.status(404).json({ error: 'ファイルが見つかりません' });
  }
});

// ── Images ────────────────────────────────────
const ALLOWED_IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'webp'];

app.post('/itoco/api/images', (req, res) => {
  const folder = req.query.folder;
  if (!folder) return res.status(400).json({ error: 'フォルダ未設定' });
  const { data, ext } = req.body;
  if (!ALLOWED_IMAGE_EXTS.includes(ext)) return res.status(400).json({ error: '対応していない画像形式です' });
  try {
    const imagesDir = path.join(folder, 'images');
    if (!fs.existsSync(imagesDir)) fs.mkdirSync(imagesDir);
    const filename = Date.now() + '.' + ext;
    fs.writeFileSync(path.join(imagesDir, filename), Buffer.from(data, 'base64'));
    res.json({ path: `./images/${filename}` });
  } catch {
    res.status(500).json({ error: '画像の保存に失敗しました' });
  }
});

app.listen(PORT, () => {
  console.log(`Server: http://localhost:${PORT}`);
  console.log(`App:    http://localhost:5173`);
});