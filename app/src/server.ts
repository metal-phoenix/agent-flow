/**
 * Combined HTTP server: serves the visualizer UI and streams events via SSE.
 * Reuses the extension's hook server, transcript parser, and session watcher.
 */
import * as http from 'http'
import { exec, execFile } from 'child_process'

import { createRelay } from '../../scripts/relay'
import { serveStatic } from './static'
import { flattenStats } from './stats'
import { createStatsWatcher } from './stats-watcher'
import { resolveTranscriptRoots } from '../../extension/src/constants'
import * as os from 'os'
import { isAllowedRequestHost } from '../../extension/src/request-guard'

interface ServerOptions {
  port: number
  host: string
  openBrowser: boolean
  workspace: string
  verbose?: boolean
}

export async function startServer(options: ServerOptions) {
  const { port, host, openBrowser, workspace } = options

  const relay = await createRelay({ workspace, verbose: options.verbose })

  // Builds /stats and /stats/flat in the background and caches the result —
  // the HTTP handler below only ever reads that cache, so a transcript root
  // with hundreds of large files can never make a stats request block.
  const roots = resolveTranscriptRoots(os.homedir())
  const statsWatcher = createStatsWatcher({ roots })
  console.log(`Watching transcript roots: ${roots.join(', ')}`)

  // 27 Nov 2026: one summary line a minute, always (not only with --verbose), so `docker logs agent-flow`
  // shows the service is reading transcripts. Interval: AGENT_FLOW_LOG_SUMMARY_MS (default 60000; 0 = off).
  const summaryMs = Number(process.env.AGENT_FLOW_LOG_SUMMARY_MS ?? 60_000)
  if (Number.isFinite(summaryMs) && summaryMs > 0) {
    const t = setInterval(() => {
      try {
        const { stats, warmingUp } = statsWatcher.getSnapshot(1)
        const r = stats.running
        console.log(`[summary] ${new Date().toISOString()} files=${statsWatcher.fileCount()} sessions_running=${r.sessions} `
          + `helpers_running=${r.helpers} jobs=${r.jobs.join(',') || '-'} tokens_today=${stats.today.tokens}${warmingUp ? ' (warming up)' : ''}`)
      } catch (err) {
        console.error(`[summary] failed: ${err instanceof Error ? err.message : String(err)}`)
      }
    }, summaryMs)
    t.unref?.()
  }

  // Requests that don't match a loopback Host header, or the configured
  // AGENT_FLOW_ALLOWED_HOST (set when running behind a reverse proxy), are
  // rejected outright — see request-guard.ts.
  const allowedHost = process.env.AGENT_FLOW_ALLOWED_HOST

  const server = http.createServer((req, res) => {
    if (!isAllowedRequestHost(req.headers.host, allowedHost)) {
      res.writeHead(403, { 'Content-Type': 'text/plain' })
      res.end('Forbidden')
      return
    }

    // SSE endpoint
    if (req.url === '/events') {
      return relay.handleSSE(req, res)
    }

    // Stats (read-only JSON). /stats = full detail, /stats/flat = HA sensors.
    // Always served from the in-memory cache built by statsWatcher — never
    // computed inline, so this never blocks on disk I/O regardless of
    // transcript root size. `days` is clamped to whatever the watcher has
    // actually cached (AGENT_FLOW_STATS_WINDOW_DAYS, default 7); it can
    // narrow the response but can't widen it past what's been scanned.
    // /api/stats and /api/stats/flat are aliases (27 Nov 2026): LifeOS's proxy defaults to /api/stats.
    if (req.method === 'GET' && req.url && /^\/(api\/)?stats(\/flat)?(\?|$)/.test(req.url)) {
      try {
        const u = new URL(req.url.replace(/^\/api\//, '/'), 'http://localhost')
        const days = Math.min(90, Math.max(1, Number(u.searchParams.get('days')) || 7))
        const { stats, warmingUp } = statsWatcher.getSnapshot(days)
        const body = u.pathname === '/stats/flat'
          ? { ...flattenStats(stats), warming_up: warmingUp }
          : { ...stats, warmingUp }
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        res.end(JSON.stringify(body))
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'stats failed' }))
      }
      return
    }

    // Static files (UI)
    if (req.method === 'GET') {
      return serveStatic(req, res)
    }

    res.writeHead(404)
    res.end('Not found')
  })

  server.listen(port, host, () => {
    const displayHost = host === '0.0.0.0' ? '127.0.0.1' : host
    const url = `http://${displayHost}:${port}`
    console.log(`Server running at ${url}`)
    if (host !== '127.0.0.1' && host !== 'localhost') {
      console.log(`Bound to ${host} — make sure AGENT_FLOW_ALLOWED_HOST matches the Host header reaching this server (e.g. a reverse proxy's upstream Host).`)
    }
    console.log('Waiting for agent events...\n')

    if (openBrowser) {
      openURL(url)
    }
  })

  // Cleanup on exit. Idempotent — repeat signals (Ctrl+C spam, SIGTERM+SIGHUP,
  // etc.) would otherwise run the shutdown twice.
  let shuttingDown = false
  function cleanup() {
    if (shuttingDown) return
    shuttingDown = true
    server.close()
    relay.dispose()
    statsWatcher.stop()
    process.exit(0)
  }
  process.on('SIGINT', cleanup)
  process.on('SIGTERM', cleanup)
  // SIGHUP fires when the controlling terminal closes (SSH session drops, tmux
  // pane killed). Without a handler, Node's default behavior is to terminate
  // without running cleanup — so session_end never flushes.
  process.on('SIGHUP', cleanup)
}

function openURL(url: string) {
  if (process.platform === 'win32') {
    // 'start' is a shell builtin on Windows — must use exec, not execFile
    exec(`start "" "${url}"`)
  } else {
    const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open'
    execFile(cmd, [url], () => {})
  }
}
