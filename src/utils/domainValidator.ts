export type DomainValidationReason =
  | 'empty'
  | 'valid'
  | 'whitespace'
  | 'protocol'
  | 'email'
  | 'wildcard'
  | 'path_or_query'
  | 'port'
  | 'ip_address'
  | 'leading_or_trailing_dot'
  | 'consecutive_dots'
  | 'missing_tld'
  | 'invalid_characters'
  | 'hyphen_boundary'
  | 'label_too_long'
  | 'too_long'
  | 'invalid_tld';

export interface DomainValidationResult {
  valid: boolean;
  status: 'idle' | 'valid' | 'invalid';
  reason: DomainValidationReason;
  normalizedDomain: string;
  message: string;
  suggestion?: string;
}

const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const LABEL_CHARS_RE = /^[a-z0-9-]+$/i;
const VALID_TLD_RE = /^(?:[a-z]{2,63}|xn--[a-z0-9]{2,59})$/i;

function isStrictlyValidDomain(candidate: string): boolean {
  const value = candidate.trim().toLowerCase();
  if (!value || value.length > 253) return false;
  if (IPV4_RE.test(value)) return false;
  const labels = value.split('.');
  if (labels.length < 2) return false;
  for (const label of labels) {
    if (!label || label.length > 63) return false;
    if (!LABEL_CHARS_RE.test(label)) return false;
    if (label.startsWith('-') || label.endsWith('-')) return false;
  }
  const tld = labels[labels.length - 1] ?? '';
  return VALID_TLD_RE.test(tld);
}

function tryExtractSuggestedDomain(raw: string): string | undefined {
  let candidate = raw.trim().toLowerCase();
  if (!candidate) return undefined;
  if (candidate.includes('@')) {
    candidate = candidate.split('@').pop() ?? '';
  }
  candidate = candidate.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  if (candidate.startsWith('*.')) {
    candidate = candidate.slice(2);
  }
  candidate = candidate.split(/[/?#]/)[0] ?? '';
  candidate = candidate.replace(/:\d+$/, '');
  candidate = candidate.replace(/^\.+|\.+$/g, '').replace(/\.{2,}/g, '.');
  if (isStrictlyValidDomain(candidate)) {
    return candidate;
  }
  return undefined;
}

export function validateDomainInput(rawInput: string): DomainValidationResult {
  const trimmed = rawInput.trim();
  const normalized = trimmed.toLowerCase();

  if (!trimmed) {
    return {
      valid: false,
      status: 'idle',
      reason: 'empty',
      normalizedDomain: '',
      message: 'Enter a domain name such as ghost.ai (without https://, paths, or @).',
    };
  }

  if (/\s/.test(trimmed)) {
    const collapsed = trimmed.replace(/\s+/g, '').toLowerCase();
    return {
      valid: false,
      status: 'invalid',
      reason: 'whitespace',
      normalizedDomain: normalized,
      message: 'Domain names cannot contain spaces.',
      suggestion: isStrictlyValidDomain(collapsed) ? collapsed : undefined,
    };
  }

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    return {
      valid: false,
      status: 'invalid',
      reason: 'protocol',
      normalizedDomain: normalized,
      message: 'Remove the protocol (https:// or http://) and enter only the hostname (e.g., ghost.ai).',
      suggestion: tryExtractSuggestedDomain(trimmed),
    };
  }

  if (trimmed.includes('@')) {
    return {
      valid: false,
      status: 'invalid',
      reason: 'email',
      normalizedDomain: normalized,
      message: 'Enter a domain name without an email prefix or @ symbol (e.g., ghost.ai).',
      suggestion: tryExtractSuggestedDomain(trimmed),
    };
  }

  if (trimmed.includes('*')) {
    return {
      valid: false,
      status: 'invalid',
      reason: 'wildcard',
      normalizedDomain: normalized,
      message: 'Wildcards (*) are not supported here — enter a specific domain (e.g., ghost.ai or app.ghost.ai).',
      suggestion: tryExtractSuggestedDomain(trimmed),
    };
  }

  if (/[/?#]/.test(trimmed)) {
    return {
      valid: false,
      status: 'invalid',
      reason: 'path_or_query',
      normalizedDomain: normalized,
      message: 'Remove paths, query strings, or hashes (/, ?, #) — enter only the domain name.',
      suggestion: tryExtractSuggestedDomain(trimmed),
    };
  }

  if (trimmed.includes('[') || trimmed.includes(']')) {
    return {
      valid: false,
      status: 'invalid',
      reason: 'ip_address',
      normalizedDomain: normalized,
      message: 'Enter a domain name rather than an IPv6 address.',
    };
  }

  if (/:\d+$/.test(trimmed) || trimmed.includes(':')) {
    return {
      valid: false,
      status: 'invalid',
      reason: 'port',
      normalizedDomain: normalized,
      message: 'Remove the port number (e.g., :3000) and enter only the domain name.',
      suggestion: tryExtractSuggestedDomain(trimmed),
    };
  }

  if (trimmed.startsWith('.') || trimmed.endsWith('.')) {
    return {
      valid: false,
      status: 'invalid',
      reason: 'leading_or_trailing_dot',
      normalizedDomain: normalized,
      message: 'Domain names cannot start or end with a dot (.).',
      suggestion: tryExtractSuggestedDomain(trimmed),
    };
  }

  if (trimmed.includes('..')) {
    return {
      valid: false,
      status: 'invalid',
      reason: 'consecutive_dots',
      normalizedDomain: normalized,
      message: 'Domain names cannot contain consecutive dots (..).',
      suggestion: tryExtractSuggestedDomain(trimmed),
    };
  }

  if (IPV4_RE.test(normalized)) {
    return {
      valid: false,
      status: 'invalid',
      reason: 'ip_address',
      normalizedDomain: normalized,
      message: 'Enter a domain name (e.g., ghost.ai) rather than a raw IP address.',
    };
  }

  if (normalized.length > 253) {
    return {
      valid: false,
      status: 'invalid',
      reason: 'too_long',
      normalizedDomain: normalized,
      message: 'Domain name exceeds the maximum length of 253 characters.',
    };
  }

  const labels = normalized.split('.');
  if (labels.length < 2) {
    return {
      valid: false,
      status: 'invalid',
      reason: 'missing_tld',
      normalizedDomain: normalized,
      message: 'Include a domain extension (such as .ai, .com, or .org — e.g., ghost.ai).',
    };
  }

  for (const label of labels) {
    if (!LABEL_CHARS_RE.test(label)) {
      return {
        valid: false,
        status: 'invalid',
        reason: 'invalid_characters',
        normalizedDomain: normalized,
        message: 'Use only letters (a-z), digits (0-9), hyphens (-), and dots (.).',
      };
    }
    if (label.length > 63) {
      return {
        valid: false,
        status: 'invalid',
        reason: 'label_too_long',
        normalizedDomain: normalized,
        message: `Segment "${label.slice(0, 16)}..." exceeds the 63-character label limit.`,
      };
    }
    if (label.startsWith('-') || label.endsWith('-')) {
      return {
        valid: false,
        status: 'invalid',
        reason: 'hyphen_boundary',
        normalizedDomain: normalized,
        message: 'Domain segments cannot start or end with a hyphen (-).',
      };
    }
  }

  const tld = labels[labels.length - 1] ?? '';
  if (!VALID_TLD_RE.test(tld)) {
    return {
      valid: false,
      status: 'invalid',
      reason: 'invalid_tld',
      normalizedDomain: normalized,
      message: `Top-level domain ".${tld}" must be at least 2 letters (e.g., .ai or .com).`,
    };
  }

  return {
    valid: true,
    status: 'valid',
    reason: 'valid',
    normalizedDomain: normalized,
    message: `Valid domain format (${normalized}).`,
  };
}
