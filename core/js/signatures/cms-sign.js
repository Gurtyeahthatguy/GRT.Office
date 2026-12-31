/** A detached CMS signature, as PAdES asks for one: the content's digest, the signer's certificate named, signed with a key that never leaves memory. */

import { fromHex } from './asn1.js';
import { parseCertificate } from './crypto.js';
import { seq, set, ctx, tlv, integer, objectId, octetString, algorithm, join } from './der.js';

const subtle = globalThis.crypto?.subtle;
const DATA = '1.2.840.113549.1.7.1';
const SIGNED_DATA = '1.2.840.113549.1.7.2';
const CONTENT_TYPE = '1.2.840.113549.1.9.3';
const MESSAGE_DIGEST = '1.2.840.113549.1.9.4';
const SIGNING_CERTIFICATE_V2 = '1.2.840.113549.1.9.16.2.47';
const HASH_OIDS = { 'SHA-256': '2.16.840.1.101.3.4.2.1', 'SHA-384': '2.16.840.1.101.3.4.2.2', 'SHA-512': '2.16.840.1.101.3.4.2.3' };
const RSA_WITH = { 'SHA-256': '1.2.840.113549.1.1.11', 'SHA-384': '1.2.840.113549.1.1.12', 'SHA-512': '1.2.840.113549.1.1.13' };
const ECDSA_WITH = { 'SHA-256': '1.2.840.10045.4.3.2', 'SHA-384': '1.2.840.10045.4.3.3', 'SHA-512': '1.2.840.10045.4.3.4' };
const CURVE_HASH = { 'P-256': 'SHA-256', 'P-384': 'SHA-384', 'P-521': 'SHA-512' };

/** The hash a key signs with: SHA-256 for RSA, the curve's own size for elliptic curves. */
export const hashFor = (algo) => (algo.name === 'ECDSA' ? CURVE_HASH[algo.namedCurve] : algo.hash?.name ?? algo.hash ?? 'SHA-256');

/** WebCrypto's r and s, as the DER sequence CMS wants. */
function derEcdsa(raw) {
  const half = raw.length / 2;
  return seq(integer(raw.subarray(0, half)), integer(raw.subarray(half)));
}

const attribute = (type, value) => seq(objectId(type), set(value));

/**
 * Signs bytes detached: the CMS SignedData, as DER.
 * @param {Uint8Array} data what is signed, here the PDF without its signature's gap
 * @param {{key: CryptoKey, algorithm: Object, certificate: Uint8Array, chain: Uint8Array[]}} signer
 */
export async function signDetached(data, signer) {
  const hash = hashFor(signer.algorithm);
  const cert = parseCertificate(signer.certificate);
  const serial = tlv(0x02, fromHex(cert.serial));
  const digest = new Uint8Array(await subtle.digest(hash, data));
  const certHash = new Uint8Array(await subtle.digest(hash, signer.certificate));
  const hashAlgorithm = algorithm(HASH_OIDS[hash]);
  // ESSCertIDv2 leaves its hash out when it is SHA-256, the default; the issuer and serial tie it to one certificate.
  const issuerSerial = seq(seq(ctx(4, cert.issuerBytes)), serial);
  const essCertId = hash === 'SHA-256' ? seq(octetString(certHash), issuerSerial) : seq(hashAlgorithm, octetString(certHash), issuerSerial);
  const attributes = [
    attribute(CONTENT_TYPE, objectId(DATA)),
    attribute(MESSAGE_DIGEST, octetString(digest)),
    attribute(SIGNING_CERTIFICATE_V2, seq(seq(essCertId))),
  ];
  // The signature covers the attributes as a SET; in the SignerInfo the same bytes carry the tag [0].
  const signedSet = set(...attributes);
  const ecdsa = signer.algorithm.name === 'ECDSA';
  const raw = new Uint8Array(await subtle.sign(ecdsa ? { name: 'ECDSA', hash } : signer.algorithm, signer.key, signedSet));
  const signature = ecdsa ? derEcdsa(raw) : raw;
  const signedAttrs = join([Uint8Array.of(0xa0), signedSet.subarray(1)]);
  const signerInfo = seq(
    integer(1),
    seq(cert.issuerBytes, serial),
    hashAlgorithm,
    signedAttrs,
    algorithm(ecdsa ? ECDSA_WITH[hash] : RSA_WITH[hash], ecdsa ? null : Uint8Array.of(0x05, 0x00)),
    octetString(signature),
  );
  const certificates = ctx(0, join([signer.certificate, ...signer.chain]));
  const signedData = seq(integer(1), set(hashAlgorithm), seq(objectId(DATA)), certificates, set(signerInfo));
  return seq(objectId(SIGNED_DATA), ctx(0, signedData));
}

