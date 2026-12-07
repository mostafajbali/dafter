const backupEncoding = new TextEncoder();

function backupBase64(bytes) {
  const chunks = [];
  for (let index = 0; index < bytes.length; index += 8192) {
    chunks.push(String.fromCharCode(...bytes.subarray(index, index + 8192)));
  }
  return btoa(chunks.join(''));
}

function backupBytes(encoded) {
  return Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
}

async function backupKey(passphrase, salt) {
  const material = await crypto.subtle.importKey(
    'raw', backupEncoding.encode(passphrase.normalize('NFC')), 'PBKDF2', false, ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
  );
}

async function encryptBackup(records, passphrase) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await backupKey(passphrase, salt);
  const plaintext = backupEncoding.encode(JSON.stringify({ version: 1, records }));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
  return {
    version: 2,
    salt: backupBase64(salt),
    iv: backupBase64(iv),
    ciphertext: backupBase64(new Uint8Array(ciphertext))
  };
}

async function decryptBackup(backup, passphrase) {
  const salt = backupBytes(backup.salt);
  const iv = backupBytes(backup.iv);
  if (salt.length !== 16 || iv.length !== 12) throw new Error('Invalid backup');
  const key = await backupKey(passphrase, salt);
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv }, key, backupBytes(backup.ciphertext)
  );
  return JSON.parse(new TextDecoder().decode(plaintext));
}
