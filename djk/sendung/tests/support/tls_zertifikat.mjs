// A self-signed certificate for the TLS tests, made with the openssl program into a folder the test hands in (nothing is stored in the repository).
// `name` is the certificate's common name; the alternative names always include the loopback address, `dns` adds a host name.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/** Returns { key, cert } as text. Throws with the name of the missing program when openssl is not installed. */
export function macheZertifikat(ordner, { name = 'localhost', dns = ['localhost'], ip = true } = {}) {
  const key = path.join(ordner, `${name}.key`), cert = path.join(ordner, `${name}.crt`);
  const san = [...dns.map((d) => `DNS:${d}`), ...(ip ? ['IP:127.0.0.1'] : [])].join(',');
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', `/CN=${name}`, '-addext', `subjectAltName=${san}`,
      '-keyout', key, '-out', cert], { stdio: 'ignore' });
  } catch (e) {
    throw new Error(`the TLS tests need the openssl program to make a test certificate (${e.code ?? e.message})`);
  }
  return { key: fs.readFileSync(key, 'utf8'), cert: fs.readFileSync(cert, 'utf8') };
}
