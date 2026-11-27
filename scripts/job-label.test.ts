import { test } from 'node:test'
import assert from 'node:assert/strict'
import { jobLabelFor } from './job-label'

test('jobLabelFor: Builder job transcripts get "Job N · Bob M" (27 Nov fix)', () => {
  assert.equal(jobLabelFor('/transcripts/bob1/-work-job-862/b866.jsonl'), 'Job 862 · Bob 1')
  assert.equal(jobLabelFor('/transcripts/bob2/-home-scott-builder-runner-work-job-866/c3fb.jsonl'), 'Job 866 · Bob 2')
  assert.equal(jobLabelFor('/home/me/.claude/projects/-work-job-9/x.jsonl'), 'Job 9')
  assert.equal(jobLabelFor('/home/me/.claude/projects/-home-me-code/x.jsonl'), null)
})
