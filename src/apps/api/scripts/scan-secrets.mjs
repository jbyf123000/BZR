#!/usr/bin/env node
/**
 * Phase 3 §13 验收：密钥扫描
 * 扫描前端构建产物、后端源码、Git diff、日志文件，检查是否存在密钥泄露。
 * 退出码：0 = 无泄露，1 = 发现泄露。
 * 注意：输出报告绝不打印密钥实际值。
 */

import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 仓库根目录（scripts/ 位于 src/apps/api/scripts/）
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..');

// 后端通过环境变量读取的密钥变量名
const SECRET_ENV_KEYS = [
  'VOLCANO_ASR_APP_ID',
  'VOLCANO_ASR_ACCESS_KEY',
  'VOLCANO_ASR_SECRET_KEY',
  'VOLCANO_ASR_WS_URL',
  'TEXT_MODEL_API_KEY',
  'SESSION_SECRET',
  'AUTH_SINGLE_USER_PASSWORD',
];

// 常见密钥值模式（用于在产物/diff/日志中识别泄露的密钥值）
const SECRET_VALUE_PATTERNS = [
  { name: '火山引擎 AccessKey (AKLT...)', re: /\bAKLT[A-Za-z0-9_-]{20,}\b/ },
  // 长 base64 且同时含字母+数字（避免把 camelCase 标识符误判为密钥）
  { name: '长 base64 串（含字母+数字）', re: /\b(?=[A-Za-z0-9+/]{32,}={0,2}\b)(?=[A-Za-z0-9+/]*[a-z])(?=[A-Za-z0-9+/]*[A-Z])(?=[A-Za-z0-9+/]*[0-9])[A-Za-z0-9+/]{32,}={0,2}\b/ },
  { name: 'AWS AccessKey', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'GitHub Token', re: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/ },
  { name: 'OpenAI API Key', re: /\bsk-[A-Za-z0-9_-]{20,}\b/ },
  { name: 'JWT', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
];

// 从环境读取当前实际密钥值（用于后端源码字面值检测）
const ACTUAL_SECRET_VALUES = SECRET_ENV_KEYS
  .map((k) => ({ key: k, value: process.env[k] }))
  .filter((e) => typeof e.value === 'string' && e.value.length >= 8);

const findings = [];

function addFinding(file, lineNo, matchedKey, context) {
  findings.push({ file, lineNo, matchedKey, context });
}

/**
 * 检查一行文本，发现泄露则记录。永远不在 finding 中保存密钥值本身。
 */
function checkLine(file, lineNo, line, { checkEnvNames = true, checkValuePatterns = true, checkActualValues = true, isSourceCode = false } = {}) {
  // 1) 环境变量名（前端产物中不应出现）
  if (checkEnvNames) {
    for (const k of SECRET_ENV_KEYS) {
      if (line.includes(k)) {
        addFinding(file, lineNo, `环境变量名 ${k}`);
      }
    }
  }
  // 2) 通用密钥值模式
  if (checkValuePatterns) {
    for (const p of SECRET_VALUE_PATTERNS) {
      if (p.re.test(line)) {
        addFinding(file, lineNo, `密钥模式: ${p.name}`);
      }
    }
  }
  // 3) 后端源码：检查是否硬编码了实际密钥值（区分引用 process.env.X / config.X）
  if (isSourceCode && checkActualValues) {
    for (const { key, value } of ACTUAL_SECRET_VALUES) {
      if (!line.includes(value)) continue;
      // 排除合法引用形式
      const isRef =
        line.includes(`process.env.${key}`) ||
        line.includes(`process.env['${key}']`) ||
        line.includes(`process.env["${key}"]`) ||
        new RegExp(`config\\.${key}\\b`).test(line);
      if (!isRef) {
        addFinding(file, lineNo, `疑似硬编码密钥值（对应 ${key}）`);
      }
    }
  }
}

function scanFile(filePath, opts) {
  let content;
  try {
    content = fs.readFileSync(filePath, 'utf8');
  } catch {
    return; // 二进制或不可读文件跳过
  }
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    checkLine(filePath, i + 1, lines[i], opts);
  }
}

function walk(dir, filter) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name === 'dist' || e.name === '.git') continue;
      out.push(...walk(full, filter));
    } else if (filter(full)) {
      out.push(full);
    }
  }
  return out;
}

// ---------- 1) 前端构建产物 ----------
function scanWebDist() {
  const distDir = path.join(REPO_ROOT, 'src', 'apps', 'web', 'dist');
  if (!fs.existsSync(distDir)) return;
  const files = walk(distDir, (f) => /\.(js|css|html|map)$/i.test(f));
  for (const f of files) {
    scanFile(f, { checkEnvNames: true, checkValuePatterns: true, checkActualValues: true, isSourceCode: false });
  }
}

// ---------- 2) 后端源码 ----------
function scanBackendSource() {
  const dirs = [
    path.join(REPO_ROOT, 'src', 'apps', 'api', 'src'),
    path.join(REPO_ROOT, 'src', 'packages', 'shared', 'src'),
  ];
  for (const d of dirs) {
    if (!fs.existsSync(d)) continue;
    const files = walk(d, (f) => /\.(ts|tsx|js|mjs|cjs)$/i.test(f) && !/\.test\.ts$/i.test(f));
    for (const f of files) {
      // 排除本扫描脚本自身（虽然不在 api/src 下，防御性处理）
      if (path.resolve(f) === path.resolve(__filename)) continue;
      scanFile(f, { checkEnvNames: false, checkValuePatterns: false, checkActualValues: true, isSourceCode: true });
    }
  }
}

// ---------- 3) Git diff ----------
function scanGitDiff() {
  let diff;
  try {
    diff = execSync('git -C "' + REPO_ROOT + '" diff HEAD', { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  } catch {
    return; // 非 git 仓库或 git 不可用
  }
  if (!diff) return;
  const lines = diff.split(/\r?\n/);
  let currentFile = '(unknown)';
  let newLineNo = 0;
  for (const line of lines) {
    if (line.startsWith('+++ b/')) {
      currentFile = line.slice(6);
      continue;
    }
    if (line.startsWith('@@')) {
      const m = /\+(\d+)/.exec(line);
      newLineNo = m ? parseInt(m[1], 10) - 1 : 0;
      continue;
    }
    if (line.startsWith('+') && !line.startsWith('+++')) {
      newLineNo++;
      const content = line.slice(1);
      checkLine(`git-diff:${currentFile}`, newLineNo, content, {
        checkEnvNames: false,
        checkValuePatterns: true,
        checkActualValues: true,
        isSourceCode: true,
      });
    } else if (!line.startsWith('-')) {
      if (newLineNo > 0) newLineNo++;
    }
  }
}

// ---------- 4) 日志文件 ----------
function scanLogs() {
  const logsDir = path.join(REPO_ROOT, 'src', 'data', 'logs');
  if (!fs.existsSync(logsDir)) return;
  const files = walk(logsDir, (f) => /\.log$/i.test(f));
  for (const f of files) {
    scanFile(f, { checkEnvNames: false, checkValuePatterns: true, checkActualValues: true, isSourceCode: false });
  }
}

// ---------- 主流程 ----------
scanWebDist();
scanBackendSource();
scanGitDiff();
scanLogs();

if (findings.length === 0) {
  console.log('✅ 未发现密钥泄露');
  process.exit(0);
} else {
  console.log(`❌ 发现 ${findings.length} 处泄露`);
  for (const f of findings) {
    // 注意：绝不输出密钥值本身
    console.log(`  ${f.file}:${f.lineNo}  ->  ${f.matchedKey}`);
  }
  process.exit(1);
}
