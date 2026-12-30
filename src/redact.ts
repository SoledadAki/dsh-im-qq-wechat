/**
 * Redact known local workspace paths before text leaves the machine for an IM platform.
 *
 * Handles POSIX paths, Windows backslash/forward-slash paths (matched
 * case-insensitively on drive-letter paths), and WSL `/mnt/<drive>/...` equivalents.
 */

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function redactWorkspacePaths(
  text: string,
  paths: Iterable<string>,
  replacement = '当前工作区',
): string {
  if (text === '') return text

  const caseSensitive = new Set<string>()
  const caseInsensitive = new Set<string>()

  for (const raw of paths) {
    const trimmed = raw.trim()
    if (trimmed === '') continue
    const normalized = trimmed.replace(/\\/g, '/').replace(/\/+$/, '')
    if (normalized.length < 3) continue

    const windows = /^([A-Za-z]):\/(.+)$/.exec(normalized)
    if (windows) {
      const drive = windows[1]!
      const rest = windows[2]!
      caseInsensitive.add(`${drive}:/${rest}`)
      caseInsensitive.add(`${drive}:\\${rest.replace(/\//g, '\\')}`)
      caseInsensitive.add(`/mnt/${drive.toLowerCase()}/${rest}`)
      continue
    }

    const wsl = /^\/mnt\/([A-Za-z])\/(.+)$/.exec(normalized)
    if (wsl) {
      const drive = wsl[1]!
      const rest = wsl[2]!
      caseInsensitive.add(`/mnt/${drive.toLowerCase()}/${rest}`)
      caseInsensitive.add(`${drive.toUpperCase()}:/${rest}`)
      caseInsensitive.add(`${drive.toUpperCase()}:\\${rest.replace(/\//g, '\\')}`)
      continue
    }

    caseSensitive.add(trimmed)
    caseSensitive.add(normalized)
  }

  let result = text
  for (const variant of [...caseInsensitive].sort((a, b) => b.length - a.length)) {
    result = result.replace(new RegExp(escapeRegExp(variant), 'gi'), replacement)
  }
  for (const variant of [...caseSensitive].sort((a, b) => b.length - a.length)) {
    result = result.split(variant).join(replacement)
  }
  return result
}
