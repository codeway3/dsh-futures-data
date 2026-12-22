import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const files = []
function walk(dir) {
  if (!fs.statSync(dir).isDirectory()) {
    if (dir.endsWith('.js') || dir.endsWith('.mjs')) files.push(dir)
    return
  }
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full)
    else if (full.endsWith('.js') || full.endsWith('.mjs')) files.push(full)
  }
}
for (const name of ['index.js', 'src', 'scripts', 'test']) walk(path.join(root, name))
for (const file of files) execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' })
console.log(`syntax ok: ${files.length} files`)
