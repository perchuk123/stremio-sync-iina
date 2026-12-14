const options = document.getElementById("options");
const episode = document.getElementById("episode");
const manual = document.getElementById("manual");
const confirm = document.getElementById("confirm");
const status = document.getElementById("status");

iina.onMessage("choices", ({ entries, message }) => {
  episode.replaceChildren(new Option("Choose an episode", ""));
  for (const entry of entries) episode.add(new Option(entry.label, entry.id));
  options.hidden = entries.length === 0;
  manual.value = "";
  confirm.disabled = false;
  status.textContent = message;
});
iina.onMessage("error", message => {
  status.textContent = message;
  confirm.disabled = false;
});
document.getElementById("form").addEventListener("submit", event => {
  event.preventDefault();
  if (!manual.value.trim() && !episode.value) {
    status.textContent = "Choose an episode or enter its title and number.";
    return;
  }
  confirm.disabled = true;
  status.textContent = "Verifying the episode…";
  iina.postMessage("confirm", { id: episode.value, manual: manual.value.trim() });
});
document.getElementById("skip").addEventListener("click", () => iina.postMessage("skip"));
iina.postMessage("ready");
