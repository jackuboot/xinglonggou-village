import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'

const root = process.cwd()
const tracked = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' })
  .trim()
  .split('\n')
  .filter(Boolean)
const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard'], {
  cwd: root,
  encoding: 'utf8',
})
  .trim()
  .split('\n')
  .filter(Boolean)

const patterns = [
  ['DeepSeek key', /\bsk-[A-Za-z0-9]{20,}\b/],
  ['Tencent SecretId', /\bAKID[A-Za-z0-9]{20,}\b/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{20,}\b/],
  ['private key', /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['non-empty DEEPSEEK_API_KEY', /^\s*DEEPSEEK_API_KEY=\s*\S+/],
  ['non-empty EVIDENCE_SIGNING_KEY', /^\s*EVIDENCE_SIGNING_KEY=\s*\S+/],
]

const hits = []
for (const file of [...tracked, ...untracked]) {
  let stat
  try {
    stat = statSync(file)
  } catch {
    continue
  }
  if (!stat.isFile() || stat.size > 2 * 1024 * 1024) continue
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    continue
  }
  if (text.includes('\u0000')) continue
  const lines = text.split(/\r?\n/)
  lines.forEach((line, index) => {
    for (const [label, pattern] of patterns) {
      if (pattern.test(line)) hits.push({ file, line: index + 1, label })
    }
  })
}

if (hits.length) {
  console.error(`secret scan failed: ${hits.length} hit(s)`)
  for (const hit of hits) console.error(`- ${hit.file}:${hit.line} [${hit.label}]`)
  process.exit(1)
}
console.log(`secret scan passed: ${tracked.length + untracked.length} files, 0 hits`)
