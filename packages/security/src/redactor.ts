const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/((?:postgres|postgresql|mysql|mariadb|mssql|sqlserver):\/\/[^:\s/]+:)([^@\s]+)(@)/gi, '$1***$3'],
  [/(password\s*[:=]\s*['"]?)([^'"\s,;]+)(['"]?)/gi, '$1***$3'],
  [/(api[_-]?key\s*[:=]\s*['"]?)([^'"\s,;]+)(['"]?)/gi, '$1***$3'],
  [/(Bearer\s+)([A-Za-z0-9\-._~+/]+=*)/gi, '$1***'],
  [/\b(sk-[A-Za-z0-9_-]{12,}|lcl_[A-Za-z0-9]{12,}|hf_[A-Za-z0-9]{12,})\b/g, '***'],
];

export function redactSensitiveText(input: string): string {
  let out = input || '';
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function redactRecord(obj: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!obj) return undefined;
  const copy: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (/pass|secret|token|key|auth|credential/i.test(k)) {
      copy[k] = '***';
    } else if (typeof v === 'string') {
      copy[k] = redactSensitiveText(v);
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      copy[k] = redactRecord(v as Record<string, unknown>);
    } else {
      copy[k] = v;
    }
  }
  return copy;
}
