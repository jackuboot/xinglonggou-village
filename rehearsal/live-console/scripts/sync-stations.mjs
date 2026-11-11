import { copyFileSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const source = join(root, 'shared', 'stations.json')
const target = join(root, 'cloudfunctions', 'live-console-api', 'stations.json')

copyFileSync(source, target)
const manifest = JSON.parse(readFileSync(target, 'utf8'))
console.log(`stations synced: ${manifest.version} · ${manifest.stations.length} windows`)
