import { parseSSHFileTarget } from './sshPathParser'
import type { ParsedLink } from './types'

const HTTP_PROTOCOLS = new Set(['http:', 'https:'])

function isLikelyMappedLink(url: URL): boolean {
  const hostname = url.hostname.toLowerCase()
  if (!hostname || hostname === 'localhost') {
    return false
  }

  const labels = hostname.split('.')
  if (labels.length < 3) {
    return false
  }

  const subdomain = labels[0]
  return /.+-[a-f0-9]{10}$/.test(subdomain)
}

export function classifyLink(href: string, baseUrl: string = window.location.origin): ParsedLink | null {
  if (!href) {
    return null
  }

  let url: URL
  try {
    url = new URL(href, baseUrl)
  } catch {
    return null
  }

  if (!HTTP_PROTOCOLS.has(url.protocol)) {
    return {
      kind: 'other',
      href,
      url,
    }
  }

  if (parseSSHFileTarget(href, baseUrl)) {
    return {
      kind: 'ssh-file',
      href,
      url,
    }
  }

  if (isLikelyMappedLink(url)) {
    return {
      kind: 'mapped-link',
      href,
      url,
    }
  }

  return {
    kind: 'external-link',
    href,
    url,
  }
}
