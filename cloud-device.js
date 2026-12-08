// This store remembers the unlock material only on a device the user chooses to trust.
let deviceDatabase;
function openCloudDevice() {
  deviceDatabase ||= new Promise((resolve, reject) => {
    const request = indexedDB.open('dafter-cloud-device', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('device');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return deviceDatabase;
}

async function cloudDeviceEntry(mode, update) {
  const database = await openCloudDevice();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction('device', mode);
    const request = update(transaction.objectStore('device'));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
  });
}

async function storeCloudDevice(phrase, session) {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify({ phrase, session }));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
  await cloudDeviceEntry('readwrite', store => store.put({ key, iv, ciphertext }, 'account'));
}

async function readCloudDevice() {
  const entry = await cloudDeviceEntry('readonly', store => store.get('account'));
  if (!entry) return null;
  const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: entry.iv }, entry.key, entry.ciphertext);
  return JSON.parse(new TextDecoder().decode(bytes));
}

function removeCloudDevice() {
  return cloudDeviceEntry('readwrite', store => store.delete('account'));
}
