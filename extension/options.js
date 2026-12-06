const workerUrlInput = document.getElementById("workerUrl");
const syncSecretInput = document.getElementById("syncSecret");
const statusEl = document.getElementById("status");

chrome.storage.local.get(["workerUrl", "syncSecret"], ({ workerUrl, syncSecret }) => {
  if (workerUrl) workerUrlInput.value = workerUrl;
  if (syncSecret) syncSecretInput.value = syncSecret;
});

document.getElementById("saveBtn").addEventListener("click", async () => {
  const workerUrl = workerUrlInput.value.trim().replace(/\/+$/, "");
  const syncSecret = syncSecretInput.value.trim();

  await chrome.storage.local.set({ workerUrl, syncSecret });
  statusEl.textContent = "Settings saved.";
});

document.getElementById("testBtn").addEventListener("click", async () => {
  const workerUrl = workerUrlInput.value.trim().replace(/\/+$/, "");
  if (!workerUrl) {
    statusEl.textContent = "Enter a Worker URL first.";
    return;
  }

  statusEl.textContent = "Testing connection...";
  try {
    const res = await fetch(`${workerUrl}/api/health`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    statusEl.textContent = data.ok ? "Connected to PinDock Worker." : "Unexpected response.";
  } catch (err) {
    statusEl.textContent = `Connection failed: ${err.message}`;
  }
});
