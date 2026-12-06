const PLATFORMS = ["youtube", "reddit", "x", "instagram", "tiktok", "facebook", "pinterest"];
const container = document.getElementById("platforms");
const notice = document.getElementById("configNotice");

container.innerHTML = PLATFORMS.map(
  (p) => `
  <div class="row">
    <div>
      <span class="name">${p}</span>
      <span class="status" id="status-${p}"></span>
    </div>
    <button class="sync-btn" data-platform="${p}">Sync</button>
  </div>
`
).join("");

chrome.storage.local.get(["workerUrl", "syncSecret"], ({ workerUrl, syncSecret }) => {
  if (!workerUrl || !syncSecret) {
    notice.style.display = "block";
  }
});

document.getElementById("openSettings").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});

async function runSync(platform) {
  const btn = document.querySelector(`[data-platform="${platform}"]`);
  const status = document.getElementById(`status-${platform}`);
  btn.disabled = true;
  status.className = "status";
  status.textContent = "syncing...";

  try {
    const res = await chrome.runtime.sendMessage({ action: "SYNC_PLATFORM", platform });
    if (res?.ok) {
      status.textContent = `+${res.syncedCount}`;
    } else {
      status.className = "status err";
      status.textContent = res?.error ? "error" : "failed";
      if (res?.error) status.title = res.error;
    }
  } catch (err) {
    status.className = "status err";
    status.textContent = "error";
    status.title = err?.message || "Unknown error";
  } finally {
    btn.disabled = false;
  }
}

document.querySelectorAll(".sync-btn").forEach((btn) => {
  btn.addEventListener("click", () => runSync(btn.dataset.platform));
});

document.getElementById("syncAll").addEventListener("click", async (e) => {
  e.target.disabled = true;
  for (const p of PLATFORMS) {
    await runSync(p); // Sequential to avoid opening 7 heavy SPA tabs at once
  }
  e.target.disabled = false;
});
