import assert from 'node:assert/strict'
import test from 'node:test'

import { redactWorkspacePaths } from '../src/redact.js'

test('redacts Windows paths regardless of slash style, case, or WSL mount form', () => {
  const input = [
    'Opened E:\\AI\\Work\\MyApp\\src\\index.ts',
    'and e:\\ai\\work\\myapp\\README.md',
    'plus e:/AI/Work/MyApp/package.json',
    'and /mnt/e/AI/Work/MyApp/lib/index.js',
  ].join('\n')

  const output = redactWorkspacePaths(input, ['E:\\AI\\Work\\MyApp'])
  assert.equal(output, [
    'Opened 当前工作区\\src\\index.ts',
    'and 当前工作区\\README.md',
    'plus 当前工作区/package.json',
    'and 当前工作区/lib/index.js',
  ].join('\n'))
})

test('redacts Windows and WSL variants derived from a WSL workspace path', () => {
  const output = redactWorkspacePaths(
    'Files: /mnt/d/projects/demo/a.ts and D:\\projects\\demo\\b.ts and d:/projects/demo/c.ts',
    ['/mnt/d/projects/demo'],
  )
  assert.equal(output, 'Files: 当前工作区/a.ts and 当前工作区\\b.ts and 当前工作区/c.ts')
})

test('redacts longest nested paths first and skips overly short paths', () => {
  const output = redactWorkspacePaths(
    'Root / and /home/alice/work/sub/file.ts in /home/alice/work/other.ts',
    ['/', 'C:', '/home/alice/work', '/home/alice/work/sub'],
  )
  assert.equal(output, 'Root / and 当前工作区/file.ts in 当前工作区/other.ts')
})
