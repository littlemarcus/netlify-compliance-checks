const REQUIRED = [
  'Content-Security-Policy: frame-ancestors',
  'Strict-Transport-Security: max-age=31536000',
  'X-Content-Type-Options: nosniff',
  'Referrer-Policy',
  'Permissions-Policy',
]

const [base, ...paths] = process.argv.slice(2)
if (!base) {
  console.error('Usage: node check-headers.mjs <baseUrl> [path ...]')
  process.exit(2)
}

let failed = 0
for (const path of paths.length ? paths : ['/']) {
  const url = new URL(path, base).toString()
  const res = await fetch(url, { redirect: 'follow' })
  console.log(`\n${url} (${res.status})`)
  for (const rule of REQUIRED) {
    const [name, ...rest] = rule.split(':')
    const mustContain = rest.join(':').trim()
    const actual = res.headers.get(name.trim())
    const ok = actual !== null && (!mustContain || actual.includes(mustContain))
    if (!ok) failed++
    console.log(`  ${ok ? '✓' : '✗'} ${rule}${ok ? '' : `  (got ${actual === null ? 'nothing' : `"${actual}"`})`}`)
  }
}
console.log(failed ? `\n${failed} header check(s) failed` : '\nAll header checks passed')
process.exit(failed ? 1 : 0)
