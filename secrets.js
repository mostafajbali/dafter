const iterations = 600000;
const encoder = new TextEncoder();
const encode = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const decode = value => Uint8Array.from(atob(value), character => character.charCodeAt(0));

async function passwordKey(passphrase, salt) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
  );
}

async function encryptPassword(password, passphrase) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await passwordKey(passphrase, salt);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(password));
  return { salt: encode(salt), iv: encode(iv), ciphertext: encode(ciphertext) };
}

async function decryptPassword(secret, passphrase) {
  const key = await passwordKey(passphrase, decode(secret.salt));
  const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(secret.iv) }, key, decode(secret.ciphertext));
  return new TextDecoder().decode(bytes);
}
