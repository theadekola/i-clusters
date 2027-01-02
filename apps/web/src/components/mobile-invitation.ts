// These public download links are supplied by a trusted administrator, not
// themselves evidence of certificate authenticity. Never put tokens in a QR.
export function addCertificateLinks(invitation: string, profile: string, ca: string): string {
  const link = new URL(invitation);
  const controller = new URL(link.searchParams.get('server') || '');
  if (
    link.protocol !== 'iclusters:' ||
    link.hostname !== 'connect' ||
    Array.from(link.searchParams.keys()).join(',') !== 'server' ||
    controller.protocol !== 'https:' ||
    controller.username ||
    controller.password ||
    controller.search ||
    controller.hash
  ) {
    throw new Error('Use a trusted HTTPS controller address.');
  }
  const params = new URLSearchParams();
  for (const [kind, input] of [
    ['profile', profile],
    ['ca', ca],
  ] as const) {
    const value = input.trim();
    if (!value) continue;
    const invalid = new Error('Enter a direct HTTPS download URL with no credentials, query or fragment.');
    if (!/^https:\/\//i.test(value) || value.length > 2048 || /[\s\u0000-\u001f\u007f\\?#]/u.test(value)) throw invalid;
    const authority = value.slice('https://'.length).split('/', 1)[0];
    if (!authority || authority.includes('@')) throw invalid;
    const url = new URL(value);
    if (
      url.protocol !== 'https:' ||
      !url.hostname ||
      url.username ||
      url.password ||
      url.port === '0' ||
      url.search ||
      url.hash ||
      !(kind === 'profile' ? /\.mobileconfig$/i : /\.(crt|cer)$/i).test(url.pathname)
    )
      throw invalid;
    params.set(kind, url.href);
  }
  return params.size ? invitation + '&' + params.toString() : invitation;
}
