import { getCACertificates, setDefaultCACertificates } from 'node:tls';

// Native Windows clients use the certificates trusted by their operating
// system as well as Node's existing roots. Certificate verification stays on;
// no credentials, custom PEM files or untrusted response data configure trust.
// Node 24.5+ documents this additive API; the project pins Node 24.21.
if (process.platform === 'win32') {
  setDefaultCACertificates([...getCACertificates('default'), ...getCACertificates('system')]);
}
