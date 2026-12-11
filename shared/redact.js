// SEC-01 Redactor: every error message passes through this before it is shown or stored.

/**
 * SEC-01 Remove the API key, any Bearer token and anything shaped like a Groq key.
 * @param {unknown} text
 * @param {string[]} [secrets] exact secrets to remove
 * @returns {string}
 */
export function redact(text, secrets = []) {
  let s = String(text == null ? '' : text);
  for (const secret of secrets) {
    if (secret && secret.length >= 6) s = s.split(secret).join('[redacted]');
  }
  s = s.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]');
  s = s.replace(/\bgsk_[A-Za-z0-9]{8,}\b/g, '[redacted]');
  return s;
}
