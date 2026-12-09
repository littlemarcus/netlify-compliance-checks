import { createServer } from 'node:http'
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import pa11y from 'pa11y'
import puppeteer from 'puppeteer'

const MIME = {
  '.html': 'text/html', '.htm': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.json': 'application/json', '.map': 'application/json', '.xml': 'application/xml', '.txt': 'text/plain',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
}

const CONCURRENCY = 4

export const onPostBuild = async ({ constants, netlifyConfig, inputs, utils }) => {
  const publishDir = resolve(constants.PUBLISH_DIR)

  const headerFailures = checkHeaders(netlifyConfig.headers ?? [], inputs.requiredHeaders)
  const a11yFailures = await checkAccessibility(publishDir, inputs)

  const report = {
    siteId: constants.SITE_ID ?? null,
    deployId: process.env.DEPLOY_ID ?? null,
    commit: process.env.COMMIT_REF ?? null,
    context: process.env.CONTEXT ?? 'local',
    checkedAt: new Date().toISOString(),
    standard: inputs.standard,
    headerFailures,
    a11yFailures,
  }
  await writeReport(report)
  printReport(report)

  const a11yCount = a11yFailures.reduce((n, p) => n + p.issues.length, 0)
  const summary = `${headerFailures.length} header failure(s), ${a11yCount} accessibility issue(s)`

  if (headerFailures.length + a11yCount === 0) {
    utils.status.show({ title: 'Compliance checks passed', summary: `${inputs.standard} and security headers OK` })
  } else if (inputs.enforce) {
    utils.build.failBuild(`Compliance checks failed: ${summary}. The deploy was not published.`)
  } else {
    utils.status.show({ title: 'Compliance checks: issues found (not enforced)', summary })
  }
}

// A required header must be set on "/*". A "Name: text" rule also applies to every path that sets the header.
function checkHeaders(rules, required) {
  const failures = []
  for (const entry of required) {
    const [rawName, ...rest] = entry.split(':')
    const name = rawName.trim()
    const mustContain = rest.join(':').trim()
    const setBy = rules.flatMap((rule) =>
      Object.entries(rule.values ?? {})
        .filter(([key]) => key.toLowerCase() === name.toLowerCase())
        .map(([, value]) => ({ path: rule.for, value: String(value) })),
    )
    if (!setBy.some(({ path }) => path === '/*')) {
      failures.push({ header: name, problem: 'missing from site-wide (/*) header rules' })
    }
    if (!mustContain) continue
    for (const { path, value } of setBy) {
      if (!value.includes(mustContain)) {
        failures.push({ header: name, problem: `value for "${path}" must contain "${mustContain}"`, actual: value })
      }
    }
  }
  return failures
}

async function checkAccessibility(publishDir, inputs) {
  const pages = (await readdir(publishDir, { recursive: true }))
    .filter((file) => /\.html?$/i.test(file))
    .map((file) => file.split(sep).join('/'))
    .filter((file) => !inputs.ignorePaths.includes(file))
    .sort()

  const server = await serve(publishDir)
  const base = `http://127.0.0.1:${server.address().port}`
  let browser

  const scan = async (file) => {
    const urlPath = '/' + file.replace(/(^|\/)index\.html$/, '$1')
    const url = base + urlPath.split('/').map(encodeURIComponent).join('/')
    const res = await fetch(url, { method: 'HEAD' })
    if (!res.ok) throw new Error(`Could not load ${file} for scanning (HTTP ${res.status})`)
    const result = await pa11y(url, {
      browser,
      standard: inputs.standard,
      runners: ['htmlcs', 'axe'],
      includeWarnings: false,
    })
    const issues = result.issues
      .filter((i) => i.type === 'error')
      .map(({ code, message, selector, runner }) => ({ code, message, selector, runner }))
    return { page: urlPath, issues }
  }

  const results = []
  try {
    browser = await puppeteer.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] })
    const queue = [...pages]
    const worker = async () => {
      while (queue.length) {
        try {
          results.push(await scan(queue.shift()))
        } catch (error) {
          queue.length = 0
          throw error
        }
      }
    }
    await Promise.all(Array.from({ length: CONCURRENCY }, worker))
  } finally {
    await browser?.close()
    server.close()
  }
  return results.filter((r) => r.issues.length).sort((a, b) => a.page.localeCompare(b.page))
}

function serve(root) {
  const server = createServer(async (req, res) => {
    try {
      let path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
      if (path.endsWith('/')) path += 'index.html'
      const file = resolve(root, '.' + path)
      if (!file.startsWith(root + sep)) return res.writeHead(403).end()
      const body = await readFile(file)
      res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' }).end(body)
    } catch {
      res.writeHead(404).end()
    }
  })
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)))
}

async function writeReport(report) {
  await mkdir('.netlify', { recursive: true })
  await writeFile('.netlify/compliance-report.json', JSON.stringify(report, null, 2))
}

function printReport({ headerFailures, a11yFailures, standard }) {
  console.log(`\nSecurity headers: ${headerFailures.length ? 'FAIL' : 'PASS'}`)
  for (const f of headerFailures) console.log(`  ✗ ${f.header}: ${f.problem}${f.actual ? ` (got "${f.actual}")` : ''}`)
  console.log(`\nAccessibility (${standard}): ${a11yFailures.length ? 'FAIL' : 'PASS'}`)
  for (const { page, issues } of a11yFailures) {
    console.log(`  ${page}`)
    for (const i of issues) console.log(`    ✗ [${i.runner}] ${i.message}\n      ${i.selector}`)
  }
  console.log('')
}
