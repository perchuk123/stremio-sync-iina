const login = document.getElementById("login");
const email = document.getElementById("email");
const password = document.getElementById("password");
const logout = document.getElementById("logout");
const status = document.getElementById("status");
const submit = login.querySelector("button");

iina.onMessage("account-state", state => {
  login.hidden = state.connected;
  logout.hidden = !state.connected;
  logout.disabled = submit.disabled = false;
  status.textContent = state.message || (state.connected
    ? "Connected to Stremio."
    : "Your session key is stored in the macOS Keychain.");
});

login.addEventListener("submit", event => {
  event.preventDefault();
  submit.disabled = true;
  status.textContent = "Signing in…";
  iina.postMessage("sign-in", { email: email.value, password: password.value });
  password.value = "";
});

logout.addEventListener("click", () => {
  logout.disabled = true;
  iina.postMessage("sign-out");
});

iina.postMessage("ready");
