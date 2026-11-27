import * as path from 'path'

/** 27 Nov 2026: Builder job transcripts get a readable label from their path, e.g. `Job 866 · Bob 2`.
 *  Before this every Builder session was labelled with the first words of its prompt ("You are the .."),
 *  so 180+ sessions looked identical. Path forms: <root>/-work-job-862/<id>.jsonl (Bob 1) and
 *  <root>/-home-scott-builder-runner-work-job-866/<id>.jsonl (Bob 2); the root folder is bob1 / bob2. */
export function jobLabelFor(filePath: string): string | null {
  const dir = path.basename(path.dirname(filePath))
  const m = /(?:^|-)job-(\d+)(?:-|$)/.exec(dir)
  if (!m) return null
  const root = path.basename(path.dirname(path.dirname(filePath)))
  const b = /^bob(\d+)$/i.exec(root)
  return b ? `Job ${m[1]} · Bob ${b[1]}` : `Job ${m[1]}`
}
