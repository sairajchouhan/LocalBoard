import { readSettings, serverOrigin } from "./rules.js";

const $ = (/** @type {string} */ id) => /** @type {HTMLInputElement} */ (document.getElementById(id));
const radios = /** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll('input[name="open"]'));

const settings = readSettings(await chrome.storage.sync.get(null));
$("enabled").checked = settings.enabled;
for (const radio of radios) radio.checked = radio.value === settings.open;
$("server").value = settings.server;
const showEnabled = () => ($("where").disabled = !$("enabled").checked);
showEnabled();

$("enabled").addEventListener("change", () => {
  showEnabled();
  void chrome.storage.sync.set({ enabled: $("enabled").checked });
});
for (const radio of radios) radio.addEventListener("change", () => void chrome.storage.sync.set({ open: radio.value }));
$("server").addEventListener("change", () => {
  const origin = serverOrigin($("server").value);
  $("error").hidden = !!origin;
  if (origin) {
    $("server").value = origin;
    void chrome.storage.sync.set({ server: origin });
  }
});
