import pako from 'pako';
import type { StudioDocument } from './types';

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  const b64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(input: string): Uint8Array {
  const padded = input
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(input.length / 4) * 4, '=');

  if (typeof atob === 'function') {
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  }
  return new Uint8Array(Buffer.from(padded, 'base64'));
}

/**
 * Encodes raw jxl_from_tree code using pako deflate + base64url,
 * compatible with https://www.januschka.com/jxl-art/?zcode=...
 */
export function encodeZcodeUrl(code: string, baseUrl?: string): string {
  const utf8 = new TextEncoder().encode(code);
  const deflated = pako.deflate(utf8, { level: 9 });
  const encoded = bytesToBase64Url(deflated);
  if (!baseUrl) return `?zcode=${encoded}`;
  const url = new URL(baseUrl);
  url.searchParams.set('zcode', encoded);
  return url.toString();
}

/**
 * Decodes a `?zcode=` payload (or full URL containing `?zcode=`) back into raw jxl_from_tree code.
 */
export function decodeZcodeUrl(input: string): string | null {
  try {
    let token = input.trim();
    if (token.includes('zcode=')) {
      const idx = token.indexOf('?');
      const params = new URLSearchParams(idx >= 0 ? token.slice(idx + 1) : token);
      token = params.get('zcode') ?? '';
    }
    if (!token) return null;
    const bytes = base64UrlToBytes(token);
    const inflated = pako.inflate(bytes);
    return new TextDecoder().decode(inflated);
  } catch {
    return null;
  }
}

/**
 * Encodes a full StudioDocument JSON into a compressed `?studio=` query string.
 */
export function encodeStudioUrl(doc: StudioDocument, baseUrl?: string): string {
  const json = JSON.stringify(doc);
  const utf8 = new TextEncoder().encode(json);
  const deflated = pako.deflate(utf8, { level: 9 });
  const encoded = bytesToBase64Url(deflated);
  if (!baseUrl) return `?studio=${encoded}`;
  const url = new URL(baseUrl);
  url.searchParams.set('studio', encoded);
  return url.toString();
}

/**
 * Decodes a `?studio=` query param (or full URL) back into a StudioDocument.
 */
export function decodeStudioUrl(input: string): StudioDocument | null {
  try {
    let token = input.trim();
    if (token.includes('studio=')) {
      const idx = token.indexOf('?');
      const params = new URLSearchParams(idx >= 0 ? token.slice(idx + 1) : token);
      token = params.get('studio') ?? '';
    }
    if (!token) return null;
    const bytes = base64UrlToBytes(token);
    const inflated = pako.inflate(bytes);
    const parsed = JSON.parse(new TextDecoder().decode(inflated)) as StudioDocument;
    if (parsed && parsed.version === 1 && parsed.root && parsed.directives) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

const STORAGE_KEY_DOC = 'jxl-art-studio:doc:v1';
const STORAGE_KEY_SLOTS = 'jxl-art-studio:slots:v1';

export function saveDocumentToStorage(doc: StudioDocument): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY_DOC, JSON.stringify(doc));
    }
  } catch {
    // ignore quota errors
  }
}

export function loadDocumentFromStorage(): StudioDocument | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(STORAGE_KEY_DOC);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StudioDocument;
    return parsed?.version === 1 && parsed.root && parsed.directives ? parsed : null;
  } catch {
    return null;
  }
}

export function saveNamedDocument(name: string, doc: StudioDocument): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const existing = listNamedDocuments();
    existing[name] = doc;
    localStorage.setItem(STORAGE_KEY_SLOTS, JSON.stringify(existing));
  } catch {
    // ignore
  }
}

export function listNamedDocuments(): Record<string, StudioDocument> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(STORAGE_KEY_SLOTS);
    return raw ? (JSON.parse(raw) as Record<string, StudioDocument>) : {};
  } catch {
    return {};
  }
}
