# Files signed by LibreOffice

Made by LibreOffice 26.2 on 5 December 2026 with a self-signed test
certificate, CN=GRT Signature Test, valid until 5 December 2028. Nobody
trusts it. `libreoffice-signatures.test.js` checks that GRT reads both
signatures as intact and untrusted, and as broken once a byte changes.

# Key files for signing

`sign-rsa.p12` (AES), `sign-legacy.p12` (RC2 and Triple DES) and
`sign-ec.p12` (P-384, Triple DES) were made by OpenSSL 3.5 with self-signed
test certificates, CN=GRT Sign Test and CN=GRT Sign Test EC. Their password
is `test-password`; the keys sign nothing but these tests.
`pdf-sign.test.js` signs PDFs with them.
