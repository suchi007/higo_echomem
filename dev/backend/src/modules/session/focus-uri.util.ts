export type FocusResourceType = 'ssh_file' | 'mapped_app' | 'url';

const SSH_FILE_URI_PATTERN = /^\/api\/ssh-environments\/[^/]+\/files\/.+/i;

function getNormalizedBaseDomain(): string {
  return (process.env.BASE_DOMAIN || '')
    .trim()
    .toLowerCase()
    .replace(/^\.+/, '');
}

export function isSshFileUri(uri: string): boolean {
  if (SSH_FILE_URI_PATTERN.test(uri)) {
    return true;
  }

  try {
    const parsed = new URL(uri);
    return SSH_FILE_URI_PATTERN.test(parsed.pathname);
  } catch {
    return false;
  }
}

export function isMappedAppUri(uri: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }

  const suffix = getNormalizedBaseDomain();
  if (!suffix) {
    return false;
  }

  const host = parsed.hostname.toLowerCase();
  return host === suffix || host.endsWith(`.${suffix}`);
}

export function inferFocusType(uri: string): FocusResourceType {
  if (isSshFileUri(uri)) {
    return 'ssh_file';
  }

  if (isMappedAppUri(uri)) {
    return 'mapped_app';
  }

  return 'url';
}

export function isCompliantFocusUri(uri: string): boolean {
  return isSshFileUri(uri) || isMappedAppUri(uri);
}